import { z } from "zod";

export const GitHubReleaseSourceSchema = z.object({
  type: z.literal("github-release"),
  repo: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  assetRegex: z.string().default("\\.ipa$"),
  includePrerelease: z.boolean().default(false),
});

export const AltStoreSourceSchema = z.object({
  type: z.literal("altstore-source"),
  url: z.string().url(),
  bundleIdentifier: z.string().min(1),
  downloadUrlTemplate: z.string().min(1).optional(),
});

export const DirectUrlSourceSchema = z.object({
  type: z.literal("direct-url"),
  url: z.string().url(),
  version: z.string().min(1).optional(),
});

export const AppSourceSchema = z.discriminatedUnion("type", [
  GitHubReleaseSourceSchema,
  AltStoreSourceSchema,
  DirectUrlSourceSchema,
]);

export const AppEntrySchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().min(1),
  enabled: z.boolean().default(true),
  bundleId: z.string().min(1).optional(),
  bundleName: z.string().min(1).optional(),
  removeExtensions: z.boolean().default(false),
  removeWatch: z.boolean().default(false),
  removeUisd: z.boolean().default(false),
  enableDocs: z.boolean().default(false),
  source: AppSourceSchema,
});

export const AppsConfigSchema = z.object({
  keepReleasesPerApp: z.number().int().min(1).max(20).default(3),
  apps: z.array(AppEntrySchema),
});

export type AppSource = z.infer<typeof AppSourceSchema>;
export type AppEntry = z.infer<typeof AppEntrySchema>;
export type AppsConfig = z.infer<typeof AppsConfigSchema>;

export interface ReleaseMetadata {
  id: string;
  name: string;
  version: string;
  bundleId: string;
  bundleVersion: string;
  ipaFileName: string;
  ipaSizeBytes: number;
  signedAt: string;
  upstreamUrl: string;
  upstreamTag?: string;
}
