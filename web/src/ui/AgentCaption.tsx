// The caption bar over the main view while an agent moves it (agentWindow.ts): which agent, its reason as plain text,
// chips for what it showed, Back to the view before, and Close to keep the view without the caption.

import { ArrowLeft, Bot, X } from 'lucide-preact';
import { backFromAgent, closeCaption } from '../agentWindow.ts';
import { useApp } from '../store.ts';
import { Button } from './common.tsx';

export function AgentCaption() {
  const driven = useApp((s) => s.driven);
  if (!driven) return null;
  return (
    <div class="agent-caption" role="region" aria-label="What the agent is showing">
      {driven.driving && (
        <span class="agent-chip">
          <Bot size={14} aria-hidden="true" />
          Driven by {driven.agent}
        </span>
      )}
      <p class="agent-caption-text" role="status">
        {driven.caption}
      </p>
      {driven.chips.length > 0 && (
        <ul class="agent-caption-chips" aria-label="Shown">
          {driven.chips.map((c) => (
            <li key={c} class="chip">
              {c}
            </li>
          ))}
        </ul>
      )}
      <Button icon={ArrowLeft} small kind="quiet" title="Back to the view before the agent moved it" onClick={backFromAgent}>
        Back
      </Button>
      <Button icon={X} small kind="quiet" aria-label="Close the caption" title="Keep this view, close the caption" onClick={closeCaption} />
    </div>
  );
}
