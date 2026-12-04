// R24 evidence: connected mapped centreline features, not proximity or crossing lines.
// Shared coordinate vertices are evidence of a junction in the shipped network.
// Different feature IDs alone are not evidence of different roads (OSM splits ways).
import type { RoadInput, RoadNetwork } from './types';

export const isPrivateLane = (r: Pick<RoadInput, 'osmClass' | 'widthSource' | 'registered'>) =>
  r.osmClass === 'service' && !(r.registered ?? r.widthSource === 'bma');

export function buildRoadNetwork(roads: RoadInput[]): RoadNetwork {
  const nodes: RoadNetwork = {};
  const at = new Map<string, Set<string>>();
  for (const r of roads) {
    if (isPrivateLane(r) || r.centerline.length < 2) continue;
    nodes[r.id] = { name: r.name.trim(), widthM: r.widthM, neighbours: [] };
    for (const p of r.centerline) {
      const key = p.join(',');
      let ids = at.get(key);
      if (!ids) { ids = new Set(); at.set(key, ids); }
      ids.add(r.id);
    }
  }
  const neighbours = new Map<string, Set<string>>();
  for (const ids of at.values()) if (ids.size > 1) for (const id of ids) {
    let others = neighbours.get(id);
    if (!others) { others = new Set(); neighbours.set(id, others); }
    for (const other of ids) if (other !== id) others.add(other);
  }
  for (const [id, others] of neighbours) nodes[id].neighbours = [...others];
  return nodes;
}

/** Keep all same-name segments reachable from frontages and their immediate junctions.
 * This compact subgraph suffices for R24 and travels with the site input to the analysis worker. */
export function relevantRoadNetwork(network: RoadNetwork, ids: string[]): RoadNetwork {
  const result: RoadNetwork = {};
  for (const id of ids) {
    const start = network[id];
    if (!start) continue;
    const visited = new Set<string>();
    const queue = [id];
    for (let i = 0; i < queue.length; i++) {
      const key = queue[i];
      if (visited.has(key)) continue;
      visited.add(key);
      const n = network[key];
      if (!n) continue;
      result[key] = n;
      if (key === id || (start.name && n.name === start.name)) queue.push(...n.neighbours);
    }
  }
  return result;
}

/** Return the named connecting road reached entirely along qualifying public road widths.
 * Unknown, unnamed or disconnected data cannot establish the connection. Current edits win
 * over the stored widths, but never change public/private classification. */
export function connectingRoad(network: RoadNetwork, roads: RoadInput[], id: string, need: number): string | null {
  const start = network[id];
  if (!start?.name) return null;
  const edited = new Map(roads.map(r => [r.id, r]));
  const seen = new Set<string>();
  const queue = [id];
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i];
    if (seen.has(key)) continue;
    seen.add(key);
    const n = network[key];
    const r = edited.get(key);
    if (!n || (r && isPrivateLane(r)) || (r?.widthM ?? n.widthM) < need) continue;
    if (n.name && n.name !== start.name) return n.name;
    // An unnamed way may only be a split segment of the same road. Cannot prove a path via it.
    if (n.name === start.name) queue.push(...n.neighbours);
  }
  return null;
}

/** Connected, named public ways describe one physical road, even at bends.
 * The representative ID is only a grouping label, never a geometric choice.
 * Anonymous ways stay distinct unless their planes coincide geometrically. */
export function physicalRoadIds(network: RoadNetwork): Map<string, string> {
  const groups = new Map<string, string>();
  for (const [id, start] of Object.entries(network)) {
    if (groups.has(id)) continue;
    groups.set(id,id);
    if (!start.name) continue;
    const queue = [id];
    for (let i=0; i<queue.length; i++) for (const next of network[queue[i]].neighbours) {
      if (groups.has(next) || network[next]?.name !== start.name) continue;
      groups.set(next,id);
      queue.push(next);
    }
  }
  return groups;
}
