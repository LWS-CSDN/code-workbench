export function updatePayload(info: {
  updatable: boolean;
  cliVersion: string | null;
  latest: string | null;
  updateMode: string;
} | undefined): { version?: string } | null;
