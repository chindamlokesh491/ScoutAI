import nodemailer from 'nodemailer';
import {ImapFlow} from 'imapflow';
import {simpleParser} from 'mailparser';
import {config} from './config.js';
import {admin} from './db.js';
export function smtpReady(){return Boolean(config.SMTP_USER&&config.SMTP_PASS);}
export function imapReady(){return Boolean(config.IMAP_USER&&config.IMAP_PASS);}
export async function sendApprovedEmail(outreach:{id:string;recipient:string;subject:string;body:string}){
 if(!smtpReady())throw new Error('SMTP credentials are not configured');
 const transporter=nodemailer.createTransport({host:config.SMTP_HOST,port:config.SMTP_PORT,secure:true,auth:{user:config.SMTP_USER,pass:config.SMTP_PASS},connectionTimeout:12000,socketTimeout:15000});
 // Message-ID is fixed per outreach record for tracing; do not blindly resend uncertain deliveries.
 const result=await transporter.sendMail({from:{name:config.EMAIL_FROM_NAME,address:config.SMTP_USER!},to:outreach.recipient,subject:outreach.subject,text:outreach.body,messageId:'<scoutai-'+outreach.id+'@scoutai.local>',headers:{'X-ScoutAI-Message':outreach.id}});
 return result.messageId;
}
export async function syncInbox(){
 if(!imapReady())throw new Error('IMAP credentials are not configured');
 const client=new ImapFlow({host:config.IMAP_HOST,port:config.IMAP_PORT,secure:true,auth:{user:config.IMAP_USER!,pass:config.IMAP_PASS!},logger:false});
 let imported=0;
 await client.connect();
 try{
  const lock=await client.getMailboxLock('INBOX');
  try{
   const since=new Date(Date.now()-14*24*60*60*1000);
   for await(const msg of client.fetch({since},{uid:true,source:true,envelope:true})){
    if(!msg.source)continue;
    const parsed=await simpleParser(msg.source);
    const sender=parsed.from?.value[0]?.address?.toLowerCase();const text=parsed.text?.slice(0,12000);
    if(!sender||!text)continue;
    const refHeaders=[parsed.inReplyTo,...(Array.isArray(parsed.references)?parsed.references:[parsed.references])].filter(Boolean).join(' ');
    const {data:outbound}=await admin.from('outreach_messages').select('id,request_id,listing_id,external_message_id,recipient').eq('recipient',sender).eq('status','sent').order('sent_at',{ascending:false}).limit(20);
    const matched=outbound?.find(o=>o.external_message_id&&refHeaders.includes(o.external_message_id));
    if(!matched)continue;
    const externalId=parsed.messageId||'imap-uid-'+msg.uid+'-'+sender;
    const {data:inserted,error}=await admin.from('supplier_responses').upsert({outreach_id:matched.id,request_id:matched.request_id,listing_id:matched.listing_id,external_message_id:externalId,body:text,status:'received'},{onConflict:'external_message_id',ignoreDuplicates:true}).select('id');
    if(!error&&inserted?.length){imported++;await admin.from('listings').update({status:'responded'}).eq('id',matched.listing_id);}
   }
  }finally{lock.release();}
 }finally{await client.logout();}
 return {imported};
}
