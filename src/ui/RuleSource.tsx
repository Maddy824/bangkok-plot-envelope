import { RULES, SOURCES } from '../engine/rules';

/** The actual cited documents, not a search or an inferred legal source. */
export function RuleSource({ clause }: { clause: string }) {
  const ids = Object.keys(SOURCES);
  return <>{clause.split(new RegExp('('+ids.join('|')+')','g')).map((part,i) => {
    const source = SOURCES[part];
    return source?.url ? <a key={i} href={source.url} title={source.title} target="_blank" rel="noreferrer" className="underline">{part}</a> : part;
  })}</>;
}

export function RuleIdLink({ id }: { id: string }) {
  const rule = RULES[id as keyof typeof RULES];
  const source = rule && SOURCES[rule.source];
  return source?.url ? <a href={source.url} title={rule.clause} target="_blank" rel="noreferrer" className="underline">{id}</a> : <>{id}</>;
}
