import type { Metadata } from "next";

export const SITE = "https://trydryrun.vercel.app";
export const proofUrl = (slug: string) => `${SITE}/p/${encodeURIComponent(slug)}`;

export function socialMetadata(
  title: string,
  description: string,
  path: string,
  imagePath = "/opengraph-image"
): Metadata {
  const url = new URL(path, SITE).href;
  const image = new URL(imagePath, SITE).href;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: "DryRun",
      locale: "en_US",
      url,
      title,
      description,
      images: [{ url: image, width: 1200, height: 630, alt: title, type: "image/png" }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [{ url: image, alt: title }],
    },
  };
}
