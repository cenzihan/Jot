const {test}=require('node:test');
const assert=require('node:assert/strict');
const {normalizeChatProfiles,profileSave,profileUse,profileRemove,syncActiveProfile}=require('../src/profiles');
const {Services}=require('../src/services');

test('migrates existing chat connection without losing its encrypted key',()=>{
  const chat={baseUrl:'https://example.com/v1',model:'first',format:'openai',key:'cipher-one'};
  assert.equal(normalizeChatProfiles(chat),true);
  assert.equal(normalizeChatProfiles(chat),false);
  assert.equal(chat.profiles.length,1);
  assert.equal(chat.profiles[0].key,'cipher-one');
  assert.equal(chat.activeProfileId,chat.profiles[0].id);
});
test('profiles switch all fields together and keep independent keys',()=>{
  const chat={baseUrl:'https://one.example/v1',model:'one',format:'openai',key:'cipher-one'};
  normalizeChatProfiles(chat);
  const first=chat.activeProfileId;
  const second=profileSave(chat,{name:'Claude',baseUrl:'https://two.example/v1',model:'two',format:'anthropic'},'cipher-two');
  profileUse(chat,second);
  assert.equal(chat.key,'cipher-two');assert.equal(chat.format,'anthropic');
  assert.throws(()=>profileRemove(chat,second),/先切换/);
  profileUse(chat,first);
  assert.equal(chat.key,'cipher-one');assert.equal(chat.model,'one');
  const before={baseUrl:chat.baseUrl,format:chat.format};chat.model='one-new';syncActiveProfile(chat,before);
  assert.equal(chat.profiles[0].model,'one-new');
  chat.baseUrl='https://new.example/v1';chat.key='';syncActiveProfile(chat,before);
  assert.equal(chat.activeProfileId,null);assert.equal(chat.profiles[0].key,'cipher-one');
  profileRemove(chat,second);assert.equal(chat.profiles.length,1);
});
test('connection test sends a real minimal request without changing records',async()=>{
  const requests=[];const store={state:{settings:{chat:{baseUrl:'https://one.example/v1',model:'one',format:'openai',key:'cipher-one',profiles:[]}},messages:[],todos:[]}};
  const service=new Services(store,async value=>value==='cipher-one'?'secret':'',async(url,options)=>{requests.push({url,options});return Response.json({choices:[{message:{content:'OK'}}]});});
  const result=await service.testConnection({baseUrl:'https://one.example/v1',model:'one',format:'openai'});
  assert.equal(result.ok,true);assert.equal(requests[0].url,'https://one.example/v1/chat/completions');
  assert.equal(requests[0].options.headers.Authorization,'Bearer secret');
  assert.equal(store.state.messages.length,0);
  await assert.rejects(service.testConnection({baseUrl:'https://two.example/v1',model:'two',format:'openai'}),/输入.*API Key/);
});
test('connection test supports Anthropic messages and explains authentication errors',async()=>{
  const store={state:{settings:{chat:{baseUrl:'https://api.anthropic.com/v1',model:'claude-test',format:'anthropic',key:'cipher',profiles:[]}}}};
  let request;const service=new Services(store,async()=> 'anthropic-secret',async(url,options)=>{request={url,options};return Response.json({content:[{type:'text',text:'OK'}]});});
  const result=await service.testConnection({baseUrl:'https://api.anthropic.com/v1',model:'claude-test',format:'anthropic'});
  assert.equal(result.ok,true);assert.equal(request.url,'https://api.anthropic.com/v1/messages');
  assert.equal(request.options.headers['x-api-key'],'anthropic-secret');
  service.fetch=async()=>new Response('',{status:401});
  await assert.rejects(service.testConnection({baseUrl:'https://api.anthropic.com/v1',model:'claude-test',format:'anthropic'}),/API Key 无效/);
});
test('official OpenAI Luna connection test uses Chat Completions tool settings',async()=>{
  const chat={baseUrl:'https://api.openai.com/v1',model:'gpt-5.6-luna',format:'openai',key:''};
  const store={state:{settings:{chat}}};
  const service=new Services(store,async()=>'',async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/chat/completions');
    const body=JSON.parse(options.body);
    assert.equal(body.reasoning_effort,'none');
    assert.equal(body.max_completion_tokens,128);
    assert.equal(body.max_tokens,undefined);
    assert.equal(body.tools[0].function.name,'manage_record');
    assert.equal(body.tool_choice,'none');
    return Response.json({choices:[{message:{content:'OK'}}]});
  });
  assert.equal((await service.testConnection(chat)).ok,true);
});
test('auto memory keeps stable preferences separate and runs after ten messages',async()=>{
  const chat={baseUrl:'https://one.example/v1',model:'one',format:'openai',key:'',memoryStable:'请说中文',memoryRecent:'旧摘要',memoryAuto:true};
  const conv={messages:Array.from({length:10},(_,i)=>({id:String(i),role:i%2?'assistant':'user',content:'消息 '+i}))};
  const store={state:{settings:{chat}},activeConversation:()=>conv,save(){this.saved=true}};
  const service=new Services(store,async()=>'',async()=>Response.json({choices:[{message:{content:'新的近期摘要'}}]}));
  await service.autoRefreshMemory();assert.equal(chat.memoryRecent,'新的近期摘要');assert.equal(chat.memoryStable,'请说中文');assert.equal(store.saved,true);
  store.saved=false;await service.autoRefreshMemory();assert.equal(store.saved,false);
});
test('Todo link suggestion is read-only and accepts only an existing active ID',async()=>{
  const action={id:'today-1',title:'写报告大纲',notes:'',status:'open',todoId:null};
  const todo={id:'todo-1',title:'课程报告',notes:'',status:'open'};
  const state={todayActions:[action],todos:[todo],settings:{chat:{baseUrl:'https://example.com/v1',model:'demo',format:'openai',key:''}}};
  const service=new Services({state},async()=>'',async()=>Response.json({choices:[{message:{content:JSON.stringify({todoId:'todo-1',reason:'报告大纲是课程报告的一部分'})}}]}));
  assert.deepEqual(await service.suggestTodoLink('today-1'),{todayId:'today-1',todoId:'todo-1',reason:'报告大纲是课程报告的一部分'});
  assert.equal(action.todoId,null);
  service.fetch=async()=>Response.json({choices:[{message:{content:'{"todoId":"invented","reason":"无依据"}'}}]});
  assert.equal(await service.suggestTodoLink('today-1'),null);
  action.todoId='todo-1';
  assert.equal(await service.suggestTodoLink('today-1'),null);
});
