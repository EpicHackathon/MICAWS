import { useLayoutEffect, useRef, useState } from 'react';

type Passage = { text: string };
type Entry = { original: string; translated: string };
type Batch = { language: string; items: { index: number; text: string }[]; controller: AbortController };

export function useTranslations(segments: Passage[], targetLanguage: string) {
  const cache = useRef<{language:string; entries: (Entry | undefined)[]}>({language:'', entries:[]});
  const pending = useRef<Batch | null>(null);
  const [revision, update] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => () => {
    pending.current?.controller.abort();
    pending.current = null;
  }, []);

  useLayoutEffect(() => {
    const active = pending.current;
    const changedLanguage = cache.current.language !== targetLanguage;
    if (active && (changedLanguage || active.items.some(i => segments[i.index]?.text !== i.text))) {
      active.controller.abort();
      pending.current = null;
    }
    if (changedLanguage || !segments.length) {
      cache.current = {language:targetLanguage, entries:[]};
      if (error) setError(null);
    }
    if (!targetLanguage || !segments.length || pending.current || (error && !changedLanguage)) return;

    const entries = cache.current.entries;
    entries.length = segments.length;
    const items: Batch['items'] = [];
    for (let i = 0; i < segments.length && items.length < 10; i++) {
      if (entries[i]?.original !== segments[i].text) items.push({index:i, text:segments[i].text});
    }
    if (!items.length) return;
    const controller = new AbortController();
    const batch = {language:targetLanguage, items, controller};
    pending.current = batch;
    void (async () => {
      try {
        const response = await fetch('/api/translate', {
          method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({texts:items.map(i => i.text), targetLanguage}),
          signal:AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]),
        });
        const data = await response.json();
        if (pending.current !== batch) return;
        if (!response.ok) throw new Error(data.error || 'Translation failed.');
        if (!Array.isArray(data.translations) || data.translations.length !== items.length ||
            data.translations.some((text: unknown) => typeof text !== 'string')) throw new Error('Invalid translation response.');
        items.forEach((item,i) => { entries[item.index] = {original:item.text, translated:data.translations[i]}; });
      } catch (cause) {
        if (pending.current === batch) setError(cause instanceof Error ? cause.message : 'Translation failed.');
      } finally {
        if (pending.current === batch) {
          pending.current = null;
          update(v => v+1);
        }
      }
    })();
  }, [segments, targetLanguage, revision, error]);

  const entries = cache.current.language === targetLanguage ? cache.current.entries : [];
  const texts = segments.map((s,i) => entries[i]?.original === s.text ? entries[i]!.translated : '');
  return {texts, error, busy:!!targetLanguage && !error && segments.some((s,i) => entries[i]?.original !== s.text),
    retry:() => { setError(null); update(v => v+1); }};
}
