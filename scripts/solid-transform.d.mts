export interface SolidTransformResult {
  readonly code: string;
  readonly map: null;
}

export function transformOpenTuiTsx(
  code: string,
  filename: string,
): Promise<SolidTransformResult | null>;
