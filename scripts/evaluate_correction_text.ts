import {readFile} from "node:fs/promises";
import {z} from "zod";
import { correctionPrompt, correctionSchema, suggestedWording } from "../server/correction.js";
import { reserveGemini } from "../server/geminiBudget.js";

// Frozen synthetic cases. Each pair includes one recognition error and one passage to preserve.
const cases = [
  ["en", "The database is slow.", "Add a cash layer.", "Store repeated lookups in memory.", "Add a cache layer."],
  ["en", "Discuss the release vote.", "We did not approve release.", "Another vote is required.", "We did not approve release."],
  ["es", "Las urnas están abiertas.", "Vamos a botar en las elecciones.", "Cada persona deposita su papeleta.", "Vamos a votar en las elecciones."],
  ["es", "Hablamos del contrato.", "No aprobamos el nuevo contrato.", "Hace falta otra reunión.", "No aprobamos el nuevo contrato."],
  ["fr", "Le train entre en gare.", "Le quai longe la voix ferrée.", "Les rails seront remplacés demain.", "Le quai longe la voie ferrée."],
  ["fr", "La date est provisoire.", "La réunion est prévue mardi.", "Nous attendons une confirmation.", "La réunion est prévue mardi."],
];
if (!process.argv.includes("--confirmed-free-tier")) throw new Error("Confirm the configured project is on the free tier before running.");
const env = process.env;
if (env.GEMINI_MODEL !== "gemini-3.5-flash-lite" || !env.GEMINI_API_KEY) throw new Error("Check the authorized free-tier model and key.");
const humanInput = process.argv.indexOf("--human-results");
const fixtures = humanInput < 0
  ? cases.map(([language,before,target,after,expected]) => ({
      id:target, language, before:[before], target, after:[after], expected,
    }))
  : z.array(z.object({
      locale:z.enum(["en","en_us","es_419","fr_fr"]), filename:z.string(), transcript:z.string().max(2000),
      reference:z.string(),
      before:z.array(z.string().max(2000)).max(2).default([]),
      after:z.array(z.string().max(2000)).max(2).default([]),
    })).min(1).max(6).parse(JSON.parse(await readFile(process.argv[humanInput+1],"utf8")))
    .map(r => ({id:r.filename, language:r.locale, before:r.before, target:r.transcript, after:r.after, expected:r.reference}));

// Admit all fixture jobs together to one review worker. Only ASR text goes into the request.
// Independent read passages omit context. Meeting fixtures may include recognized neighboring windows.
const queuedAt=performance.now();
for (const {id,language,before,target,after,expected} of fixtures) {
  const queueMs=Math.round(performance.now()-queuedAt);
  if (!target.trim()) {
    console.log(JSON.stringify({id,language,target,expected,actual:target,status:"empty recognition",queueMs}));
    continue;
  }
  await reserveGemini(env);
  const start=performance.now();
  const response=await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",{
    method:"POST", redirect:"error", signal:AbortSignal.timeout(45000),
    headers:{"Content-Type":"application/json","x-goog-api-key":env.GEMINI_API_KEY},
    body:JSON.stringify({systemInstruction:{parts:[{text:correctionPrompt}]},
      contents:[{role:"user",parts:[{text:JSON.stringify({before,target,after})}]}],
      generationConfig:{responseMimeType:"application/json",responseJsonSchema:correctionSchema}}),
  });
  if (!response.ok) {console.log(JSON.stringify({id,language,status:response.status,queueMs}));process.exitCode=1;break;}
  const data=await response.json();
  const raw=JSON.parse(data.candidates[0].content.parts.map((p:{text:string})=>p.text).join(""));
  const actual=suggestedWording(target,raw) ?? target;
  console.log(JSON.stringify({id,language,target,expected,actual,queueMs,match:actual===expected,
    elapsedMs:Math.round(performance.now()-start), tokens:data.usageMetadata?.totalTokenCount}));
}
