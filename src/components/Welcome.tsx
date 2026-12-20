import React, { useState } from 'react';
import WorkspaceIcon from './WorkspaceIcon';
import './welcome.css';

const example = [
  { topic: 'Timeline', detail: 'June 18', speaker: 'Maya', time: '00:42', quote: 'Let’s move the launch to June 18 so we have time to test.', icon: 'notes' },
  { topic: 'Design', detail: 'Final review', speaker: 'Eli', time: '01:05', quote: 'I’ll share the new designs for a final review on Friday.', icon: 'tasks' },
  { topic: 'Outreach', detail: 'Invite list', speaker: 'Jo', time: '01:26', quote: 'I’ll send the invite list to the team this afternoon.', icon: 'transcript' },
] as const;

function SampleMap() {
  const [index, select] = useState(0);
  const line = example[index];
  return <figure className="example-map" id="example">
    <figcaption><WorkspaceIcon name="map"/> Example meeting <span>Choose a topic</span></figcaption>
    <div className="example-tree">
      <strong><WorkspaceIcon name="mark"/>Launch planning</strong>
      <svg viewBox="0 0 600 60" preserveAspectRatio="none" aria-hidden="true">
        <path d="M300 0V60 M300 0C300 53 100 5 100 60 M300 0C300 53 500 5 500 60"/>
      </svg>
      <div className="example-branches">
        {example.map((item,i) => <div key={item.topic}>
          <button aria-pressed={index === i} aria-description={'Read the sample transcript for ' + item.topic + '.'}
            onClick={() => select(i)}><WorkspaceIcon name={item.icon}/>{item.topic}</button>
          <span>{item.detail}</span>
        </div>)}
      </div>
    </div>
    <div className="example-source" aria-live="polite" aria-atomic="true">
      <div><b>{line.speaker}</b> <time>{line.time}</time></div>
      <blockquote>“{line.quote}”</blockquote>
    </div>
  </figure>;
}

export default function Welcome() {
  const live = new URLSearchParams(location.search).has('dev') ? '/?dev&live' : '/?live';
  return <main className="welcome">
    <header>
      <a className="welcome-brand" href={location.search || '/'}><WorkspaceIcon name="mark"/>MICAWS</a>
      <nav aria-label="Main"><a href="#guide">How it works</a>
        <a href="/workspace" title="Requires the saved-meeting server">Saved meetings <WorkspaceIcon name="arrow"/></a>
      </nav>
    </header>
    <div className="welcome-hero">
      <section>
        <div className="welcome-tag"><i/> Live meeting notes</div>
        <h1>Meetings,<br/><em>made clear.</em></h1>
        <p>Turn a conversation into a live transcript, an editable mind map, and a list of next steps.</p>
        <a href={live} className="welcome-start">Open workspace <WorkspaceIcon name="arrow"/></a>
      </section>
      <SampleMap/>
    </div>
    <section id="guide" aria-label="How it works">
      <article><WorkspaceIcon name="mark"/><h2>Capture the conversation</h2><p>Record with your microphone or type directly into the transcript.</p></article>
      <article><WorkspaceIcon name="map"/><h2>Explore the map</h2><p>Follow topics as they appear. Open a branch to see the ideas behind it.</p></article>
      <article><WorkspaceIcon name="tasks"/><h2>Plan what’s next</h2><p>Review the summary, edit action items, and download your recording.</p></article>
    </section>
  </main>;
}
