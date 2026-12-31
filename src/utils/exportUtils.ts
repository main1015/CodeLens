import type { ProjectSnapshot } from '../types/analysis';

export interface ExportSvgOptions {
  viewBox?: string;
  width?: number;
  height?: number;
  resetWorldTransform?: boolean;
}

export function exportSvgElement(
  svgEl: SVGSVGElement | null,
  filename: string,
  options?: ExportSvgOptions
): boolean {
  if (!svgEl) return false;
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  if (!clone.getAttribute('xmlns')) {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  if (options?.viewBox) {
    clone.setAttribute('viewBox', options.viewBox);
  }
  if (options?.width) {
    clone.setAttribute('width', String(options.width));
  }
  if (options?.height) {
    clone.setAttribute('height', String(options.height));
  }
  if (options?.resetWorldTransform) {
    const world = clone.querySelector('[data-graph-world="true"]');
    if (world) {
      world.setAttribute('transform', 'translate(0, 0) scale(1)');
    }
    const bg = clone.querySelector('[data-graph-bg="true"]');
    if (bg && options.width && options.height) {
      bg.setAttribute('width', String(options.width));
      bg.setAttribute('height', String(options.height));
    }
  }
  const serializer = new XMLSerializer();
  let source = serializer.serializeToString(clone);
  if (!source.startsWith('<?xml')) {
    source = `<?xml version="1.0" standalone="no"?>\n${source}`;
  }
  const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.svg') ? filename : `${filename}.svg`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return true;
}

export function exportSnapshotJson(snapshot: ProjectSnapshot): void {
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${snapshot.projectName}-codelens-report.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
