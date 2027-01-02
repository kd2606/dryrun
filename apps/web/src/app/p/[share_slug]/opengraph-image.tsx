import { socialImage } from "@/components/social-image";
import { readProof } from "@/lib/public-reads";

export const dynamic = "force-dynamic";
export const alt = "DryRun debugging proof and test results";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ share_slug: string }> }) {
  const { data: card } = await readProof((await params).share_slug);
  if (!card) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  return socialImage(card);
}
