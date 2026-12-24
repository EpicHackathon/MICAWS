import React, { useEffect, useRef, useState } from 'react';
import { processingStatus, type ProcessingStatus, type ProcessingChoice } from '../shared/processing';
import { currentChoice, processingRequest, saveChoice, setHostProvider } from '../services/liveAI';
import './processing.css';

export default function ProcessingSettings({ trigger }: { trigger: React.RefObject<HTMLButtonElement | null> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState(currentChoice);
  const [info, setInfo] = useState<ProcessingStatus>();
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState('ollama');
  const [model, setModel] = useState('');
  const [incremental, setIncremental] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState('');
  const version = useRef(0);
  const saved = active === 'invalid' ? null : active;
  const selected = active === 'invalid' ? 'blocked' : saved?.provider ?? info?.provider;
  const onHost = ['localhost','127.0.0.1','[::1]'].includes(window.location.hostname);
  const local = onHost && info?.localEndpoint;
  const label = selected === 'gemini' ? 'Gemini · Cloud' : selected === 'ollama' ?
    (local && info?.models.includes(saved?.provider === 'ollama' ? saved.model : info.model)
      ? 'Ollama · Local' : !local ? 'Ollama · Server' : 'Ollama · Check model') : selected === 'mock' ? 'Demo AI' : 'AI settings';
  const valid = !!info && info.provider !== 'mock' && !loading && (provider === 'gemini' ? info.gemini : info.models.includes(model));
  const choice: ProcessingChoice = provider === 'gemini' ? { provider, cloudConfirmed: true } :
    { provider: 'ollama', model, incremental, ...(!local && confirm && { serverConfirmed: true as const }) };

  function draft(status?: ProcessingStatus) {
    setProvider(saved?.provider ?? (status?.provider === 'gemini' && status.gemini ? 'gemini' : 'ollama'));
    const prior = saved?.provider === 'ollama' ? saved : undefined;
    setModel(prior?.model ?? (status?.models.includes(status.model) ? status.model : status?.models[0] ?? ''));
    setIncremental(prior?.incremental ?? status?.incremental ?? false);
    setConfirm(false);
    setResult('');
  }
  async function refresh() {
    const request = ++version.current;
    setLoading(true);
    try {
      const status = processingStatus.parse(await processingRequest('status'));
      if (request !== version.current) return;
      setHostProvider(status.provider);
      setInfo(status);
      draft(status);
    } catch {
      if (request === version.current) setInfo(undefined);
    } finally { if (request === version.current) setLoading(false); }
  }
  useEffect(() => {
    void refresh();
    return () => { version.current++; };
  }, []);

  async function benchmark() {
    setTesting(true);
    setResult('');
    try {
      const { ms, capturedTask } = await processingRequest('test', choice);
      if (!Number.isFinite(ms)) throw Error('No timing available.');
      setResult((ms / 1000).toFixed(1) + ' s · ' + (ms <= 20000 ? 'Within' : 'Over') +
        ' the 20 s benchmark target. ' + (capturedTask ? 'Sample task captured.' : 'Sample task missed.'));
    } catch (e) { setResult(e instanceof Error ? e.message : 'Test failed. Check Ollama and retry.'); }
    finally { setTesting(false); }
  }
  function apply() {
    if (!valid || testing) return;
    if (!confirm && (provider === 'gemini' && (selected !== 'gemini' || !saved) ||
        provider === 'ollama' && !local)) {
      setConfirm(true);
      return;
    }
    setTemporary(!saveChoice(choice));
    setActive(choice);
    dialog.current?.close();
  }
  const cloud = provider === 'gemini';
  return <>
    <button ref={trigger} className="ai-indicator" type="button" aria-haspopup="dialog"
      aria-description="Open AI & Processing to choose where live meeting text is processed."
      onClick={() => {
        if (!testing) draft(info);
        dialog.current?.showModal();
      }}>
      {label}{temporary && ' · Tab only'}
    </button>
    <dialog ref={dialog} className="processing-dialog" aria-labelledby="processing-title">
      <header><h2 id="processing-title">AI &amp; Processing</h2>
        <button type="button" aria-description="Close settings without applying changes." onClick={() => dialog.current?.close()}>Close</button>
      </header>
      {confirm ? <section role="alert" className="processing-warning">
        <h3>{cloud ? 'Send meeting data to Gemini?' : 'Use server-side Ollama?'}</h3>
        <p>Future requests can send the existing transcript, map, tasks and extracted document text to {cloud ? 'Google Gemini for cloud processing' : 'the configured Ollama server'}. This includes automatic updates and retries.</p>
        <p>Changing providers later cannot recall data already sent. Your choice will also apply to new live meetings in this browser.</p>
        <footer>
          <button type="button" autoFocus aria-description="Keep the current provider and return to settings." onClick={() => setConfirm(false)}>Cancel</button>
          <button type="button" className="btn-primary" aria-description="Allow future live AI requests to use this provider." onClick={apply}>{cloud ? 'Allow Gemini' : 'Allow server processing'}</button>
        </footer>
      </section> : <>
        <p>{selected === 'blocked' ? 'Choose a provider to resume processing.' : 'Current provider · ' + label}</p>
        <div className="processing-connection">
          <span role="status">{loading ? 'Checking Ollama…' : !info ? 'AI settings unavailable' :
            info.ollama === 'connected' ? 'Ollama connected' : info.ollama === 'offline' ? 'Ollama offline' : 'Ollama unavailable'}</span>
          <button disabled={loading || testing} type="button" aria-description="Recheck Ollama and reload installed models and saved choices." onClick={refresh}>Refresh</button>
        </div>
        {info?.provider === 'mock' ? <p>Demo mode uses sample results. The host must turn off mock mode to use live AI.</p> :
        info && <fieldset disabled={loading || testing}>
          <label>AI provider
            <select value={provider} onChange={e => { setProvider(e.target.value); setResult(''); }}>
              <option value="ollama">Ollama</option>
              <option value="gemini" disabled={!info.gemini}>Gemini{!info.gemini && ' (unavailable)'}</option>
            </select>
          </label>
          {cloud ? <p>Cloud processing sends meeting text to Google Gemini. {info.gemini ? 'Configured by the host.' : 'Unavailable on this host.'}</p> : <>
            <label>Ollama model
              <select value={model} onChange={e => { setModel(e.target.value); setResult(''); }}>
                {!info.models.includes(model) && <option value={model} disabled>{model ? model + ' (unavailable)' : 'Select an installed model'}</option>}
                {info.models.map(name => <option key={name}>{name}</option>)}
              </select>
            </label>
            {!valid && !loading && <p>Start Ollama and install a text model on the host, then refresh.</p>}
            <label className="processing-toggle"><input type="checkbox" checked={incremental}
              onChange={e => { setIncremental(e.target.checked); setResult(''); }}/>Lightweight processing</label>
            <p>Recommended for English meetings on CPU. Both modes show transcript topics first. Lightweight requests labels only. Standard also suggests groups. Reviews, documents and translations use the full model.</p>
            <div className="processing-test">
              <button type="button" disabled={!valid} aria-description="Time one synthetic map update with this Ollama model. No meeting data is used." onClick={benchmark}>{testing ? 'Testing…' : 'Test performance'}</button>
              <p role="status">{result || 'One synthetic map update. Excludes transcription and other meeting activity.'}</p>
            </div>
            <p>{local ? 'Ollama runs on this computer.' : 'Ollama runs on the configured server, which may be on another computer.'}</p>
          </>}
        </fieldset>}
        <p>Saved in this browser for future live requests. Existing requests can finish. Transcription and saved meetings are separate.</p>
        <footer><button type="button" className="btn-primary" disabled={!valid || testing} aria-description="Use these settings for future live requests in this browser." onClick={apply}>Apply settings</button></footer>
      </>}
    </dialog>
  </>;
}
