import { socialImage } from "@/components/social-image";

export const alt = "DryRun — Debug real backend failures. Prove your fix.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return socialImage();
}
