// Shadow colours, shared by the map layers and the legend. From the app's palette: what the scheme
// casts is the plot's magenta (deepened), what the neighbours cast is the slate ink.
export type RGBA = [number, number, number, number];

export const SHADOW_SCHEME: RGBA = [143, 13, 74, 92]; // --c-accent-hover #8f0d4a
export const SHADOW_NEIGHBOUR: RGBA = [20, 32, 41, 105]; // --c-ink #142029
export const FRONTAGE_STRIP_LINE: RGBA = [143, 13, 74, 170];

export const css = (c: RGBA) => `rgba(${c[0]},${c[1]},${c[2]},${(c[3] / 255).toFixed(2)})`;
