export interface DescriptionMileageClaim {
  km: number;
  kind: 'chassis_total' | 'inspection' | 'service';
  matchedPhrase: string;
}

export interface ParsedInspectionRow {
  date: string;
  result: string;
  km: number;
}

function parseKmToken(rawNum: string): number | null {
  const digits = rawNum.replace(/[^\d]/g, '');
  if (!digits) return null;
  const val = Number(digits);
  if (!Number.isFinite(val) || val < 500 || val > 1500000) return null;
  return val;
}

/**
 * Extracts explicit chassis, inspection, or last-service mileage mentions from
 * free-text seller descriptions across IT, DE, FR, ES, NL, and EN.
 * Helps automatically detect cases like "Engine 45,000 km / Chassis 195,000 km" or "Last inspection at 92,000 km".
 */
export function extractDescriptionMileageClaims(description: string): DescriptionMileageClaim[] {
  if (!description) return [];
  const claims: DescriptionMileageClaim[] = [];

  const rules: { kind: DescriptionMileageClaim['kind']; re: RegExp }[] = [
    // Chassis / body total mileage when engine was replaced ("telaio 190.000 km", "Karosserie 190.000 km", "caisse 190 000 km")
    {
      kind: 'chassis_total',
      re: /\b(?:telaio|scocca|carrozzeria|karosserie|gesamtlaufleistung|caisse|ch[aâ]ssis)\s*(?:con|di|a|bei|[aà]|:)?\s*(\d{1,3}(?:[.\s,']\d{3})+|\d{4,6})\s*km\b/gi,
    },
    // Explicit inspection mileage ("ultima revisione a 84.500 km", "revisionata a 84.500 km", "TÜV/HU bei 84.500 km", "CT à 84 500 km")
    {
      kind: 'inspection',
      re: /\b(?:ultima\s+revisione|revisionata|revisione\s+effettuata|letzte\s+(?:hu|t[uü]v)|contr[oô]le\s+technique|itv\s+pasada|apk\s+bij)\s*(?:a|il|bei|[aà]|con|:)?\s*(?:\d{1,2}[/.-]\d{2,4}\s*(?:a|con|bei|[aà])?\s*)?(\d{1,3}(?:[.\s,']\d{3})+|\d{4,6})\s*km\b/gi,
    },
    // Explicit latest service mileage ("ultimo tagliando a 72.000 km", "tagliandata a 72.000 km", "letzter Service bei 72.000 km")
    {
      kind: 'service',
      re: /\b(?:ultimo\s+tagliando|tagliandata|tagliando\s+eseguito|distribuzione\s+(?:fatta|eseguita)|letzter?\s+(?:service|inspektion)|derni[eè]re\s+r[eé]vision)\s*(?:a|bei|[aà]|con|:)?\s*(\d{1,3}(?:[.\s,']\d{3})+|\d{4,6})\s*km\b/gi,
    },
  ];

  for (const rule of rules) {
    rule.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(description)) !== null) {
      const km = parseKmToken(m[1]);
      if (km !== null) {
        claims.push({
          km,
          kind: rule.kind,
          matchedPhrase: m[0].trim().slice(0, 80),
        });
      }
    }
  }

  return claims;
}

function normalizeItalianOrIsoDate(rawDate: string): string {
  const clean = rawDate.trim();
  const dmy = clean.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return clean;
}

/**
 * Parses either a single odometer number ("28500" / "28.500 km") OR multi-line pasted rows
 * from official inspection tables (such as Il Portale dell'Automobilista, GOV.UK MOT, Kontrola Tachometru).
 */
export function parsePastedInspectionText(rawInput: string): ParsedInspectionRow[] {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];

  const rows: ParsedInspectionRow[] = [];
  const lines = trimmed
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Pattern for table rows containing a date (DD/MM/YYYY or YYYY-MM-DD) + optional outcome + km
  const dateRowRe =
    /(\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b|\b\d{4}-\d{2}-\d{2}\b)[^\d]*?(?:\b(REGOLARE|RIPETERE|SOSPENDERE|PASS|PASSED|FAIL|FAILED|IDONEO)\b[^\d]*)?(\d{1,3}(?:[.,\s']\d{3})+|\d{3,7})/i;

  for (const line of lines) {
    const m = line.match(dateRowRe);
    if (m) {
      const date = normalizeItalianOrIsoDate(m[1]);
      const result = (m[2] ?? 'RECORDED').toUpperCase();
      const km = Number(m[3].replace(/[^\d]/g, ''));
      if (Number.isFinite(km) && km > 0 && km <= 1500000) {
        rows.push({ date, result, km });
      }
    }
  }

  if (rows.length > 0) {
    rows.sort((a, b) => a.date.localeCompare(b.date));
    return rows;
  }

  // Fallback: plain single number e.g. "28500" or "28.500 km"
  const digitsOnly = trimmed.replace(/[^\d]/g, '');
  if (digitsOnly) {
    const singleKm = Number(digitsOnly);
    if (Number.isFinite(singleKm) && singleKm > 0 && singleKm <= 1500000) {
      return [
        {
          date: new Date().toISOString().slice(0, 10),
          result: 'RECORDED',
          km: singleKm,
        },
      ];
    }
  }

  return [];
}
