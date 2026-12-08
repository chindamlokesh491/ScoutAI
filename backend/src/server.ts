import {app} from './app.js';import {config} from './config.js';app.listen(config.PORT,()=>console.log('ScoutAI API running on http://localhost:'+config.PORT));
