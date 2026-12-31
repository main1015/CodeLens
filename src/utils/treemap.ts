export interface TreemapItem<T = unknown> {
  id: string;
  label: string;
  value: number;
  data: T;
}

export interface TreemapRect<T = unknown> {
  id: string;
  label: string;
  value: number;
  data: T;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function computeTreemap<T>(
  items: TreemapItem<T>[],
  x: number,
  y: number,
  w: number,
  h: number
): TreemapRect<T>[] {
  const valid = items
    .filter((i) => i.value > 0)
    .slice()
    .sort((a, b) => b.value - a.value);

  if (valid.length === 0 || w <= 0 || h <= 0) return [];
  const total = valid.reduce((s, i) => s + i.value, 0);
  if (total <= 0) return [];

  const result: TreemapRect<T>[] = [];

  function layout(subset: TreemapItem<T>[], bx: number, by: number, bw: number, bh: number) {
    if (subset.length === 0) return;
    if (subset.length === 1) {
      result.push({ ...subset[0], x: bx, y: by, w: bw, h: bh });
      return;
    }

    const subsetSum = subset.reduce((s, i) => s + i.value, 0);
    let acc = 0;
    let splitIdx = 1;
    const half = subsetSum / 2;
    for (let i = 0; i < subset.length - 1; i++) {
      acc += subset[i].value;
      if (acc >= half) {
        splitIdx = i + 1;
        break;
      }
      splitIdx = i + 1;
    }

    const first = subset.slice(0, splitIdx);
    const second = subset.slice(splitIdx);
    const firstSum = first.reduce((s, i) => s + i.value, 0);
    const ratio = subsetSum > 0 ? firstSum / subsetSum : 0.5;

    if (bw >= bh) {
      const w1 = bw * ratio;
      layout(first, bx, by, w1, bh);
      layout(second, bx + w1, by, bw - w1, bh);
    } else {
      const h1 = bh * ratio;
      layout(first, bx, by, bw, h1);
      layout(second, bx, by + h1, bw, bh - h1);
    }
  }

  layout(valid, x, y, w, h);
  return result;
}
