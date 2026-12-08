import { createHash } from 'node:crypto';
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { config } from './config.js';
import { admin, db, row } from './db.js';

export const smtpReady = () => Boolean(config.SMTP_USER && config.SMTP_PASS);
export const imapReady = () => Boolean(config.IMAP_USER && config.IMAP_PASS);
export const mailReady = () => smtpReady() && imapReady() && config.SMTP_USER!.toLowerCase() === config.IMAP_USER!.toLowerCase();

type Outgoing = {
  id: string; recipient: string; subject: string; body: string; external_message_id: string;
  parent_message_id: string | null;
};

function smtpTransport() {
  return nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    requireTLS: config.SMTP_PORT !== 465,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
    connectionTimeout: 9000, greetingTimeout: 9000, socketTimeout: 14000, dnsTimeout: 7000,
  });
}
function inboxClient() {
  return new ImapFlow({
    host: config.IMAP_HOST, port: config.IMAP_PORT, secure: true, disableAutoIdle: true,
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000,
    auth: { user: config.IMAP_USER!, pass: config.IMAP_PASS! }, logger: false,
  });
}

export async function checkMailbox() {
  if (!mailReady()) return { configured: false, smtp: false, imap: false };
  const transporter = smtpTransport();
  const client = inboxClient();
  client.on('error', () => { /* Connection result is returned by the active command. */ });
  const timer = setTimeout(() => client.close(), 18000);
  try {
    const [smtp, imap] = await Promise.allSettled([
      transporter.verify(),
      (async () => {
        await client.connect();
        await client.mailboxOpen('INBOX');
      })(),
    ]);
    return { configured: true, smtp: smtp.status === 'fulfilled', imap: imap.status === 'fulfilled' };
  } finally {
    clearTimeout(timer);
    transporter.close();
    client.close();
  }
}

export async function processOutbox() {
  if (!mailReady()) return { status: 'mailbox_not_configured' };
  const domain = config.SMTP_USER!.split('@')[1];
  if (!domain || !/^[a-z0-9.-]+$/i.test(domain)) return { status: 'mailbox_not_configured' };
  const message: Outgoing | null = await row<Outgoing>(admin.rpc('scout_claim_message', {
    p_daily: config.EMAIL_DAILY_LIMIT, p_domain: domain,
  }));
  if (!message?.id) return { status: 'idle' };
  const transporter = smtpTransport();
  let status = 'sent';
  let messageError: string | null = null;
  try {
    const result = await transporter.sendMail({
      from: { name: config.EMAIL_FROM_NAME, address: config.SMTP_USER! },
      to: message.recipient,
      subject: message.subject,
      text: message.body,
      messageId: message.external_message_id,
      inReplyTo: message.parent_message_id ?? undefined,
      references: message.parent_message_id ?? undefined,
      headers: { 'Auto-Submitted': 'auto-generated', 'X-ScoutAI-Message': message.id },
      disableFileAccess: true, disableUrlAccess: true,
    });
    if (!result.accepted.length) {
      status = 'failed';
      messageError = 'SMTP relay rejected the recipient';
    }
  } catch (error) {
    const failure = error as { code?: string; command?: string };
    const rejected = failure.code === 'EAUTH' || failure.code === 'EENVELOPE' ||
      failure.command === 'RCPT TO' || failure.command === 'MAIL FROM';
    status = rejected ? 'failed' : 'delivery_unknown';
    messageError = rejected ? 'SMTP rejected authentication or the envelope' : 'SMTP delivery outcome is uncertain';
  } finally {
    transporter.close();
  }
  await db(admin.rpc('scout_finish_message', { p_id: message.id, p_state: status, p_error: messageError }));
  return { status };
}

export function replyText(text: string) {
  return text.split(/^\s*(?:On .+ wrote:|-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}|From:\s.*\nSent:)/mi, 1)[0]
    .split('\n').filter(line => !line.trimStart().startsWith('>')).join('\n').trim().slice(0, 12000);
}

export function threadReferences(parent: string | undefined, references: string | string[] | undefined) {
  const ids = [parent, ...(Array.isArray(references) ? references : [references])]
    .flatMap(header => header?.match(/<[^<>\s]{1,250}>/g) ?? []);
  return [...new Set(ids)].slice(0, 40);
}

export async function syncInbox() {
  if (!mailReady()) return { imported: 0 };
  const started = Date.now();
  const since = new Date(started - 14 * 86400000).toISOString();
  const pending = await db(admin.from('outreach_messages').select('id')
    .in('status', ['sent', 'delivery_unknown', 'sending']).or('claimed_at.gte.' + since + ',sent_at.gte.' + since).limit(1));
  if (!pending?.length) return { imported: 0 };
  const key = 'imap:' + createHash('sha256').update(config.IMAP_HOST + '|' + config.IMAP_USER!.toLowerCase()).digest('hex');
  const checkpoint = await db(admin.from('scout_worker_state').select('cursor_data').eq('name', key).maybeSingle());
  const client = inboxClient();
  let imported = 0;
  const deadline = setTimeout(() => client.close(), 22000);
  client.on('error', () => { /* Command errors are handled by the worker. */ });
  try {
    await client.connect();
    const mailbox = await client.mailboxOpen('INBOX');
    const validity = String(mailbox.uidValidity);
    const saved = checkpoint?.cursor_data as { validity?: string; lastUid?: number } | undefined;
    let lastUid = saved?.validity === validity && Number.isSafeInteger(saved.lastUid) ?
      saved.lastUid! : Math.max(0, mailbox.uidNext - 150);
    const stop = Math.min(mailbox.uidNext - 1, lastUid + 35);
    if (stop <= lastUid) return { imported };
    const messages = await client.fetchAll((lastUid + 1) + ':' + stop, {
      uid: true, internalDate: true, size: true, envelope: true,
    }, { uid: true });
    let paused = false;
    for (const message of messages.sort((a, b) => a.uid - b.uid)) {
      if (Date.now() - started > 16500) {
        paused = true;
        break;
      }
      const sender = message.envelope?.from?.length === 1 ? message.envelope.from[0].address?.toLowerCase() : null;
      if (sender && sender !== config.IMAP_USER!.toLowerCase() && message.size && message.size <= 2000000) {
        const candidates = await db(admin.from('outreach_messages').select('id').eq('recipient', sender)
          .in('status', ['sent', 'sending', 'delivery_unknown']).limit(1));
        if (candidates?.length) {
          const raw = await client.fetchOne(String(message.uid), { source: true }, { uid: true });
          if (raw && raw.source) {
            const parsed = await simpleParser(raw.source, { skipImageLinks: true, skipTextToHtml: true });
            const auto = String(parsed.headers.get('auto-submitted') ?? 'no').toLowerCase();
            const precedence = String(parsed.headers.get('precedence') ?? '').toLowerCase();
            const refs = threadReferences(parsed.inReplyTo, parsed.references);
            const body = replyText(parsed.text ?? '');
            if (auto === 'no' && !['bulk', 'junk', 'list'].includes(precedence) && refs.length && body) {
              const external = parsed.messageId?.slice(0, 255) || key + ':' + validity + ':' + message.uid;
              const matched = await db(admin.rpc('scout_receive', {
                p_sender: sender, p_parent: threadReferences(parsed.inReplyTo, undefined)[0] ?? null, p_refs: refs,
                p_external: external, p_body: body, p_received: new Date(message.internalDate || started).toISOString(),
              }));
              if (matched) imported++;
            }
          }
        }
      }
      lastUid = message.uid;
    }
    if (!paused) lastUid = stop;
    await db(admin.from('scout_worker_state').upsert({ name: key, cursor_data: { validity, lastUid } }));
    return { imported };
  } finally {
    clearTimeout(deadline);
    client.close();
  }
}
