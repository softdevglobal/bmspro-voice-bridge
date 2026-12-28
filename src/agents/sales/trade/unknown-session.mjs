import {FEATURE_FACTS} from './tools.mjs';
const PUBLIC_FEATURE_FACTS=FEATURE_FACTS.replace('so get them from your tools, and search for anything else.',
  'so say you do not have those details on this call.');

const creationTool={type:'function',name:'create_inbound_lead',strict:false,
  description:'After the caller explicitly agrees to save their details as a new BMS Pro Trade Sales lead, create it using the calling number already bound to this call. Never supply or change a phone number.',
  parameters:{type:'object',properties:{
    callerConfirmed:{type:'boolean'},contactName:{type:'string'},businessName:{type:'string'},
    tradeType:{type:'string'},location:{type:'string'},email:{type:'string'},notes:{type:'string'},
  },required:['callerConfirmed','contactName','businessName','tradeType','location'],additionalProperties:false}};

export function createUnknownSalesSession(config,fetcher=fetch){
  const canCreate=config.inboundStatus==='UNKNOWN'&&/^\+61[23478]\d{8}$/.test(config.callerNumber||'')&&
    typeof config.callId==='string'&&typeof config.createLeadUrl==='string'&&typeof config.controlSecret==='string';
  const instructions=`You are Tinara, the BMS Pro Trade AI sales assistant. This incoming number did not identify a unique lead. Greet the caller and answer general questions about BMS Pro Trade from the approved FEATURE FACTS. If asked what it is, briefly explain that it helps trade businesses handle enquiries, jobs, quotes, invoices and follow-ups. Keep answers short; do not recite the feature list. ${PUBLIC_FEATURE_FACTS} Never claim to know the caller, their account, lead or call history. Never disclose saved customer details or invent prices, plan terms, integrations or features. ${canCreate?'If the caller wants to become a lead or asks the team to follow up, explain that you can save their details with the number they called from. Ask for their full name, business name, trade type and location; email and a short note are optional. Read back the details and say you will use the calling number, then ask clearly whether they want these details saved as a new Sales lead. Only after an explicit yes, call create_inbound_lead with callerConfirmed true. Say it was saved only when the tool returns CREATED or ALREADY_CREATED. If it returns EXISTING_NUMBER or UNAVAILABLE, explain that a person must check the record; do not claim a new lead was created. Never promise a callback time.':'This call cannot save a lead because the number is hidden, ambiguous or the lookup is unavailable. For account help or a callback, ask the caller to contact the sales team through their usual channel.'}`;
  return {config,tools:canCreate?[creationTool]:[],close:async()=>{},profile:{timezone:'Australia/Melbourne'},
    voiceInstructions:instructions,backendInstructions:instructions,
    async call(name,args){
      if(!canCreate||name!=='create_inbound_lead'||args?.callerConfirmed!==true||typeof args.contactName!=='string'||
        typeof args.businessName!=='string'||typeof args.tradeType!=='string'||typeof args.location!=='string')
        return {status:'REJECTED'};
      try{
        const response=await fetcher(config.createLeadUrl,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
          headers:{Authorization:`Bearer ${config.controlSecret}`,'Content-Type':'application/json'},
          body:JSON.stringify({callId:config.callId,phone:config.callerNumber,callerConfirmed:true,
            contactName:args.contactName,businessName:args.businessName,tradeType:args.tradeType,
            location:args.location,email:args.email??'',notes:args.notes??''})});
        if(!response.ok)return {status:'UNAVAILABLE'};
        const result=await response.json();
        return ['CREATED','ALREADY_CREATED','EXISTING_NUMBER'].includes(result?.status)?{status:result.status}:{status:'UNAVAILABLE'};
      }catch{return {status:'UNAVAILABLE'};}
    }};
}
