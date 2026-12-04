import type { MetadataRoute } from 'next';

import { webManifest } from '@/lib/site-config/metadata';
import { currentSite } from '@/lib/site-config/server';

// The site comes from the Host header, as everywhere (middleware doesn't run for the manifest).
// On tribes.build it is the platform's manifest.
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  return webManifest(await currentSite());
}
