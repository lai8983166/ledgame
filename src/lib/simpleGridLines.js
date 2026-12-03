// Both canvases paint opaque strips on backing-pixel boundaries.
export function gridLineWidth(pixelRatio) {
  return Math.max(1, Math.round(pixelRatio));
}

export function drawGridLines(context, left, top, width, height, border, closeRight, closeBottom, strideX = width, strideY = height) {
  context.fillStyle = "#ffffff";
  for (let x = 0; x < width; x += strideX) context.fillRect(left + x, top, border, height);
  for (let y = 0; y < height; y += strideY) context.fillRect(left, top + y, width, border);
  if (closeRight) context.fillRect(left + width - border, top, border, height);
  if (closeBottom) context.fillRect(left, top + height - border, width, border);
}
