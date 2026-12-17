import { ImageResponse } from "@vercel/og";

export const runtime = "edge";

export function GET() {
  return new ImageResponse(<div style={{ fontSize: 64 }}>Notes</div>, { width: 1200, height: 630 });
}
