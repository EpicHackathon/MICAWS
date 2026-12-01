import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import CorrectionReview from "../src/components/CorrectionReview.js";

test("review requires acceptance and discards late suggestions after context changes", async t => {
  const dom = new JSDOM('<div id="root"></div>');
  const keys = ["window", "document", "IS_REACT_ACT_ENVIRONMENT"];
  const descriptors = keys.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  for (const [i, value] of [dom.window, dom.window.document, true].entries())
    Object.defineProperty(globalThis, keys[i], {value, configurable:true, writable:true});
  const {createRoot} = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    keys.forEach((key,i) => descriptors[i] ? Object.defineProperty(globalThis,key,descriptors[i]) : delete globalThis[key]);
  });
  const accepted = [];
  let finish;
  let signal;
  const render = key => act(async () => root.render(React.createElement(CorrectionReview, {
    key, request: s => { signal=s; return new Promise(resolve => { finish=resolve; }); }, apply: s => accepted.push(s)
  })));
  const click = text => act(async () => [...document.querySelectorAll("button")].find(b => b.textContent===text).click());
  await render("old");
  await click("Check wording with AI");
  await render("new");
  assert.equal(signal.aborted,true);
  await act(async () => finish({suggestion:"Obsolete"}));
  assert.ok(!document.body.textContent.includes("Obsolete"));
  await click("Check wording with AI");
  await act(async () => finish({suggestion:"Check the cache."}));
  await click("Keep wording");
  assert.deepEqual(accepted, []);
  await click("Check wording with AI");
  await act(async () => finish({suggestion:"Check the cache."}));
  await click("Use suggestion");
  assert.deepEqual(accepted, ["Check the cache."]);
});
import {useAutomaticReview,reviewTiming} from "../src/hooks/useAutomaticReview.js";

test("automatic review skips history, pauses for decisions, and ignores late results after switching sessions",async t=>{
  const dom=new JSDOM('<div id="root"></div>');
  const keys=["window","document","IS_REACT_ACT_ENVIRONMENT"];
  const old=keys.map(k=>Object.getOwnPropertyDescriptor(globalThis,k));
  [dom.window,dom.window.document,true].forEach((v,i)=>Object.defineProperty(globalThis,keys[i],{value:v,configurable:true,writable:true}));
  const {createRoot}=await import("react-dom/client");
  const root=createRoot(document.getElementById("root"));
  const interval=reviewTiming.interval;
  reviewTiming.interval=5;
  t.after(async()=>{await act(async()=>root.unmount());reviewTiming.interval=interval;dom.window.close();
    keys.forEach((k,i)=>old[i]?Object.defineProperty(globalThis,k,old[i]):delete globalThis[k]);});
  let view, finish,signal;
  const calls=[];
  function Probe({lines,session}){
    view=useAutomaticReview(lines,true,session,(i,s)=>{
      signal=s;calls.push(lines[i].id);return new Promise(resolve=>{finish=resolve;});
    });
    return null;
  }
  const line=id=>({id,revision:1,text:id});
  const render=(lines,session="a")=>act(async()=>root.render(React.createElement(Probe,{lines,session})));
  const tick=()=>act(async()=>new Promise(resolve=>setTimeout(resolve,25)));
  await render([line("existing")]);
  await act(async()=>view.toggle());
  await tick();
  assert.deepEqual(calls,[]);
  const lines=[line("existing"),line("new"),line("tail")];
  await render(lines);await tick();
  await act(async()=>finish({suggestion:"Revised"}));
  await tick();
  assert.deepEqual(calls,["new"]);
  assert.equal(view.proposal.text,"Revised");
  await act(async()=>view.dismiss());await tick();
  assert.deepEqual(calls,["new","tail"]);
  await render([],"b");
  assert.ok(signal.aborted);
  await act(async()=>finish({suggestion:"Late"}));
  assert.equal(view.proposal,null);
  assert.equal(view.enabled,false);
});
