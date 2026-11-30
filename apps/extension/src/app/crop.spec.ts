import { MAX_ZOOM, centered, clampCrop, cropSide, dragged, square, zoomed } from './crop';

describe('recadrage carré de la photo', () => {
  const wide = { width: 400, height: 200 };
  const tall = { width: 300, height: 900 };

  it('part du plus grand carré centré', () => {
    expect(square(wide, centered(wide))).toEqual({ sx: 100, sy: 0, side: 200 });
    expect(square(tall, centered(tall))).toEqual({ sx: 0, sy: 300, side: 300 });
  });

  it('le zoom réduit le carré, borné entre 1 et le maximum', () => {
    expect(cropSide(wide, 2)).toBe(100);
    expect(zoomed(wide, centered(wide), 10).zoom).toBe(MAX_ZOOM);
    expect(zoomed(wide, centered(wide), 0.2).zoom).toBe(1);
  });

  it('glisser déplace l’image sous le cadre sans en sortir', () => {
    const start = centered(wide);
    expect(square(wide, dragged(wide, start, 50, 0, 100))).toEqual({ sx: 0, sy: 0, side: 200 });
    expect(square(wide, dragged(wide, start, -500, 0, 100))).toEqual({
      sx: 200,
      sy: 0,
      side: 200,
    });
    const near = zoomed(wide, start, 2);
    expect(square(wide, dragged(wide, near, 0, 20, 100))).toEqual({ sx: 150, sy: 30, side: 100 });
  });

  it('un zoom arrière ramène le cadre dans l’image', () => {
    const corner = clampCrop(wide, { zoom: 4, x: 0, y: 0 });
    expect(corner).toEqual({ zoom: 4, x: 25, y: 25 });
    expect(zoomed(wide, corner, 1)).toEqual({ zoom: 1, x: 100, y: 100 });
  });
});
