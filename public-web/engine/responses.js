'use strict';
const {readSse,providerDetail}=require('./stream');

function responsesInput(messages){
  return messages.flatMap(message=>{
    if(message.responsesOutput)return message.responsesOutput;
    if(message.role==='tool'){
      return {type:'function_call_output',call_id:message.tool_call_id,output:message.content};
    }
    return {role:message.role,content:message.content??''};
  });
}

function responsesTool(tool){
  return {type:'function',...tool.function,strict:false};
}

function normalizeResponses(response,key){
  if(response?.status==='incomplete')throw Error('模型输出被截断，请缩小请求后重试');
  if(['failed','cancelled'].includes(response?.status))throw Error('Responses 模型请求失败或已取消'+providerDetail(response.error,key));
  if(response?.status!=='completed'||!Array.isArray(response.output))throw Error('模型返回格式不兼容 OpenAI Responses');

  const text=[];
  const calls=[];
  for(const item of response.output){
    if(item.type==='message'){
      for(const part of item.content){
        if(part.type==='output_text')text.push(part.text);
        if(part.type==='refusal')text.push(part.refusal);
      }
    }
    if(item.type==='function_call'){
      if(item.status==='incomplete'||!item.call_id||!item.name||typeof item.arguments!=='string'){
        throw Error('工具调用不完整');
      }
      calls.push({id:item.call_id,type:'function',function:{name:item.name,arguments:item.arguments}});
    }
  }
  return {
    role:'assistant',
    content:text.join(''),
    responsesOutput:response.output,
    ...(calls.length?{tool_calls:calls}:{})
  };
}

async function readResponses(res,onText,key){
  if(!res.headers.get('content-type')?.includes('text/event-stream')){
    const message=normalizeResponses(await res.json(),key);
    if(message.content)onText(message.content);
    return message;
  }
  let final;
  let streamedText=false;
  await readSse(res,data=>{
    if(data==='[DONE]')return;
    const event=JSON.parse(data);
    switch(event.type){
      case 'response.output_text.delta':
      case 'response.refusal.delta':
        if(typeof event.delta==='string'&&event.delta){
          streamedText=true;
          onText(event.delta);
        }
        break;
      case 'response.completed':
      case 'response.incomplete':
      case 'response.failed':
        final=normalizeResponses(event.response,key);
        break;
      case 'error':
        throw Error('Responses 流式服务返回错误'+providerDetail(event.error||event,key));
    }
  });
  if(!final)throw Error('连接提前中断，未执行不完整操作');
  if(!streamedText&&final.content)onText(final.content);
  return final;
}

module.exports={responsesInput,responsesTool,normalizeResponses,readResponses};
