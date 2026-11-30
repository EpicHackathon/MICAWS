import test from "node:test";
import assert from "node:assert/strict";
import { createCorrectionHandler } from "../api/correction.js";
import { newPassage, revisePassage } from "../src/shared/livePassage.js";
import { getDemoState } from "../src/shared/demo.js";
import { emptyMeetingState } from "../src/shared/meetingSchema.js";

test("live revisions preserve original wording and timing and reject an obsolete review", () => {
  const first = newPassage({time:2,speaker:"A",text:"a cash layer"});
  const second = newPassage({time:2,speaker:"A",text:"a cash layer"});
  assert.notEqual(first.id,second.id);
  const revised = revisePassage([first,second],first.id,1,"a cache layer");
  assert.equal(revised[1],second);
  assert.deepEqual(revised[0],{...first,revision:2,text:"a cache layer"});
  assert.equal(revisePassage(revised,first.id,1,"late result"),revised);
  assert.deepEqual(revisePassage(revised,first.id,2,first.original)[0],{...first,revision:3});
});

test("live wording checks use only bounded source context and preserve provider boundaries", async t => {
  let calls=0;
  const input={before:["Database latency"],target:"We need a cash layer",after:["Keep recent lookups in memory"]};
  const request=(data=input)=>new Request("http://localhost/api/correction",{method:"POST",body:JSON.stringify(data)});
  t.mock.method(globalThis,"fetch",async (_url,options)=>{
    calls++;
    assert.deepEqual(JSON.parse(JSON.parse(options.body).messages[1].content),input);
    return Response.json({message:{content:JSON.stringify({heard:"cash",replacement:"cache"})}});
  });
  const live=createCorrectionHandler({AI_PROVIDER:"ollama"});
  assert.equal((await live(request({...input,before:["1","2","3"]}))).status,400);
  assert.equal((await createCorrectionHandler({MEETING_MOCK:"true"})(request())).status,503);
  assert.deepEqual(await (await live(request())).json(),{suggestion:"We need a cache layer"});
  assert.equal(calls,1);
});

test("mock reassessment replaces a superseded quote while preserving a manually protected one", () => {
  const line={time:1,speaker:null,text:"a cash layer"};
  const before=getDemoState([line],emptyMeetingState);
  const context={corrections:[{...line,text:"a cache layer",previousText:line.text}]};
  const after=getDemoState([],before,context);
  assert.ok(after.nodes.some(n=>n.summary==="a cache layer"));
  assert.ok(!after.nodes.some(n=>n.summary===line.text));
  const id=before.nodes.find(n=>n.summary===line.text).id;
  assert.ok(getDemoState([],before,{...context,lockedIds:[id]}).nodes.some(n=>n.summary===line.text));
});
