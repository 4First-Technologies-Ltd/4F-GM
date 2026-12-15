import { ImageResponse } from 'next/og';

export const alt = '4FG Smart Gas Monitor: know your gas level before it runs out';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

// One share card for every page that does not set its own. Drawn here so it needs no image file.
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center',
          padding: '80px', background: '#EDF7ED', color: '#1A2E1A',
        }}
      >
        <div style={{ fontSize: 30, letterSpacing: 6, color: '#2D7450', textTransform: 'uppercase' }}>4First Technologies</div>
        <div style={{ fontSize: 88, fontWeight: 700, marginTop: 24, lineHeight: 1.05 }}>4FG Smart Gas Monitor</div>
        <div style={{ fontSize: 36, marginTop: 32, color: '#2D7450' }}>
          Know your gas level before it runs out.
        </div>
        <div style={{ fontSize: 28, marginTop: 16, opacity: 0.75 }}>
          Live cylinder monitoring · automatic refills · verified gas suppliers
        </div>
      </div>
    ),
    size,
  );
}
