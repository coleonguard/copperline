import { parseAddress } from '@copperline/agent-api';
import { createContext, useContext } from 'react';

/** Where a click on a `[label](cl:address)` link in a message goes. Provided by the App. */
export const GoTo = createContext<(address: string) => void>(() => undefined);

/** Message text with links shown by their labels, for places a link cannot be pressed. */
export const plainText = (text: string): string =>
  text.replace(/\[([^\]\n]{1,80})\]\(cl:([^)\s]+)\)/g, (all, label: string, address: string) => (parseAddress(address) ? label : all));

/** Message text with agents' `[label](cl:address)` links as buttons that take the person there. */
export function RichText({ text }: { text: string }) {
  const go = useContext(GoTo);
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/\[([^\]\n]{1,80})\]\(cl:([^)\s]+)\)/g)) {
    if (!parseAddress(m[2]!)) continue;
    parts.push(text.slice(last, m.index));
    parts.push(<button key={m.index} className="cl-link" data-tip={m[2]} onClick={() => go(m[2]!)}>{m[1]}</button>);
    last = m.index! + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}
