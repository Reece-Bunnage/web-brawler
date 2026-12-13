// Editor geometry stays independent of the canvas, so local and online drawing agree.
export function smoothStroke(points) {
  return points.map((p, i) => !i || i === points.length - 1 ? p : [
    (points[i - 1][0] + p[0] * 2 + points[i + 1][0]) / 4,
    (points[i - 1][1] + p[1] * 2 + points[i + 1][1]) / 4,
  ]);
}
export function snapEndpoint(point, track, radius) {
  let nearest = point, distance = radius;
  for (const stroke of track) for (const endpoint of [stroke[0], stroke.at(-1)]) {
    const d = Math.hypot(endpoint[0] - point[0], endpoint[1] - point[1]);
    if (d < distance) { nearest = endpoint; distance = d; }
  }
  return [...nearest];
}
export function eraseTrack(track, center, radius) {
  const result = [];
  for (const stroke of track) {
    let chunk = [];
    const flush = () => { if (chunk.length > 1) result.push(chunk); chunk = []; };
    for (let i = 1; i < stroke.length; i++) {
      const a = stroke[i - 1], b = stroke[i], dx = b[0] - a[0], dy = b[1] - a[1];
      const ox = a[0] - center[0], oy = a[1] - center[1];
      const aa = dx * dx + dy * dy, bb = 2 * (ox * dx + oy * dy), cc = ox * ox + oy * oy - radius * radius;
      const discriminant = bb * bb - 4 * aa * cc;
      const cuts = [0, 1];
      if (aa > 0 && discriminant > 0) for (const t of [(-bb - Math.sqrt(discriminant)) / (2 * aa), (-bb + Math.sqrt(discriminant)) / (2 * aa)]) {
        if (t > 0 && t < 1) cuts.push(t);
      }
      cuts.sort((a, b) => a - b);
      for (let j = 1; j < cuts.length; j++) {
        const start = cuts[j - 1], end = cuts[j], mid = (start + end) / 2;
        if (Math.hypot(ox + dx * mid, oy + dy * mid) < radius) { flush(); continue; }
        if (!chunk.length) chunk.push([a[0] + dx * start, a[1] + dy * start]);
        chunk.push([a[0] + dx * end, a[1] + dy * end]);
      }
    }
    flush();
  }
  return result;
}
