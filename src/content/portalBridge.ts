import {
  ACTIVE_PORTAL_TARGET_KEY,
  ActivePortalTarget,
  saveCapturedInspections,
} from '../providers/inspectionsCache';

function setReactInputValue(input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value'
  )?.set;
  if (nativeSetter) {
    nativeSetter.call(input, value);
  } else {
    input.value = value;
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function normalizeDateToIso(raw: string): string {
  const s = raw.trim();
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return s;
}

function renderHelperBanner(message: string, tone: 'info' | 'success'): void {
  let host = document.getElementById('scarner-portal-bridge-banner');
  if (!host) {
    host = document.createElement('div');
    host.id = 'scarner-portal-bridge-banner';
    document.body.prepend(host);
  }
  const bg = tone === 'success' ? '#15803d' : '#0f172a';
  const border = tone === 'success' ? '#86efac' : '#3b82f6';
  host.setAttribute(
    'style',
    `position:sticky;top:0;z-index:2147483645;background:${bg};color:#ffffff;border-bottom:2px solid ${border};padding:10px 16px;font-family:system-ui,-apple-system,sans-serif;font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:space-between;gap:10px;box-shadow:0 4px 12px rgba(0,0,0,0.18);`
  );
  host.textContent = message;
}

function tryFillMitForm(target: ActivePortalTarget): boolean {
  const plateInput = document.querySelector<HTMLInputElement>(
    'input.InputTextComponent[maxlength="8"], input[placeholder*="Targa" i]'
  );
  if (!plateInput) return false;

  // 1. Pre-select AUTOVEICOLO or MOTOVEICOLO in MIT custom SelectComponent
  const desiredLabel = target.isMoto ? 'MOTOVEICOLO' : 'AUTOVEICOLO';
  const selectInput = document.querySelector<HTMLInputElement>(
    'input.SelectComponent__select-valueInput'
  );
  if (selectInput && selectInput.value.toUpperCase() !== desiredLabel) {
    const selectTrigger = document.querySelector<HTMLElement>('.SelectComponent__select');
    selectTrigger?.click();
    const optionItems = Array.from(document.querySelectorAll<HTMLElement>('.SelectComponent li'));
    const matchingLi = optionItems.find(
      (li) => (li.textContent ?? '').trim().toUpperCase() === desiredLabel
    );
    if (matchingLi) {
      matchingLi.click();
    } else {
      setReactInputValue(selectInput, desiredLabel.toLowerCase());
    }
  }

  // 2. Pre-fill license plate field (never touching CAPTCHA fields)
  if (plateInput.value.trim().toUpperCase() !== target.plate) {
    setReactInputValue(plateInput, target.plate);
  }

  return true;
}

function extractMitResultsFromDom(): {
  done: boolean;
  noInspectionsFound: boolean;
  entries: { date: string; result: string; km: number }[];
} {
  // Check visible table inside .RevisioniResults
  const tableRows = Array.from(
    document.querySelectorAll<HTMLTableRowElement>('.RevisioniResults table tbody tr')
  );
  if (tableRows.length > 0) {
    const entries: { date: string; result: string; km: number }[] = [];
    for (const tr of tableRows) {
      const cells = Array.from(tr.querySelectorAll('td')).map((td) =>
        (td.textContent ?? '').trim()
      );
      if (cells.length >= 3) {
        const rawDate = cells[0];
        const rawResult = cells[1] || 'REGOLARE';
        const kmDigits = cells[2].replace(/[^\d]/g, '');
        const km = kmDigits ? Number(kmDigits) : 0;
        if (rawDate && /\d/.test(rawDate) && km > 0) {
          entries.push({
            date: normalizeDateToIso(rawDate),
            result: rawResult.toUpperCase(),
            km,
          });
        }
      }
    }
    if (entries.length > 0) {
      return { done: true, noInspectionsFound: false, entries };
    }
  }

  // Check visible modal / alert when vehicle has 0 inspections since June 2018
  const swalText = (
    document.querySelector('.swal2-html-container')?.textContent ?? ''
  ).toLowerCase();
  if (swalText.includes('non risultano revisioni effettuate')) {
    return { done: true, noInspectionsFound: true, entries: [] };
  }

  return { done: false, noInspectionsFound: false, entries: [] };
}

function tryFillUkMotForm(target: ActivePortalTarget): boolean {
  const regInput = document.querySelector<HTMLInputElement>(
    'input[name*="registration" i], input#registration-number, input.govuk-input[type="text"]'
  );
  if (!regInput) return false;
  if (regInput.value.trim().toUpperCase().replace(/\s+/g, '') !== target.plate) {
    setReactInputValue(regInput, target.plate);
  }
  return true;
}

function extractUkMotResultsFromDom(): {
  done: boolean;
  entries: { date: string; result: string; km: number }[];
} {
  const pageText = document.body?.innerText ?? '';
  // GOV.UK MOT history blocks list test date + PASS/FAIL + "XX,XXX miles" or "XX,XXX km"
  const blockRe =
    /(\d{1,2}\s+[A-Za-z]+\s+20\d{2})[\s\S]{0,160}?\b(PASS|FAIL)\b[\s\S]{0,220}?(\d{1,3}(?:,\d{3})+|\d{3,6})\s*(miles|km)\b/gi;
  const entries: { date: string; result: string; km: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(pageText)) !== null) {
    const parsedTime = Date.parse(m[1]);
    const isoDate = Number.isNaN(parsedTime)
      ? new Date().toISOString().slice(0, 10)
      : new Date(parsedTime).toISOString().slice(0, 10);
    const rawVal = Number(m[3].replace(/[^\d]/g, ''));
    const unit = m[4].toLowerCase();
    const km = unit === 'miles' ? Math.round(rawVal * 1.60934) : rawVal;
    if (km > 0) {
      entries.push({ date: isoDate, result: m[2].toUpperCase(), km });
    }
  }
  return { done: entries.length > 0, entries };
}

async function initPortalBridge(): Promise<void> {
  const stored = await chrome.storage.local.get([ACTIVE_PORTAL_TARGET_KEY]);
  const target = stored[ACTIVE_PORTAL_TARGET_KEY] as ActivePortalTarget | undefined;
  if (!target || !target.plate) return;

  // Expire stale portal targets older than 15 minutes
  if (Date.now() - target.createdAt > 15 * 60 * 1000) return;

  const host = window.location.hostname.toLowerCase();
  const isMit = host.includes('ilportaledellautomobilista.it');
  const isUkMot = host.includes('check-mot.service.gov.uk');
  if (!isMit && !isUkMot) return;

  renderHelperBanner(
    isMit
      ? `Scarner Auto-Sync (${target.plate}): Plate & vehicle type pre-filled! Enter the Ministry CAPTCHA below, click "Valida" → "Avvia Ricerca", and Scarner will capture all km automatically.`
      : `Scarner Auto-Sync (${target.plate}): Registration pre-filled! Click Continue to view MOT history and Scarner will sync mileage automatically.`,
    'info'
  );

  let filled = false;
  let synced = false;

  const attemptFillAndCheck = async (): Promise<void> => {
    if (synced) return;

    if (!filled) {
      filled = isMit ? tryFillMitForm(target) : tryFillUkMotForm(target);
    }

    if (isMit) {
      const res = extractMitResultsFromDom();
      if (res.done) {
        synced = true;
        await saveCapturedInspections('IT', target.plate, res.entries, res.noInspectionsFound);
        await chrome.storage.local.remove([ACTIVE_PORTAL_TARGET_KEY]);
        void chrome.runtime.sendMessage({ type: 'FLUSH_TELEMETRY' });

        renderHelperBanner(
          res.noInspectionsFound
            ? `✓ Scarner synced: 0 inspections recorded since June 2018 for ${target.plate}. AutoScout24 updated!`
            : `✓ Scarner synced ${res.entries.length} official inspection(s) for ${target.plate} — AutoScout24 updated! Closing…`,
          'success'
        );
        setTimeout(() => {
          window.close();
        }, 1600);
      }
    } else if (isUkMot) {
      const res = extractUkMotResultsFromDom();
      if (res.done) {
        synced = true;
        await saveCapturedInspections('GB', target.plate, res.entries, false);
        await chrome.storage.local.remove([ACTIVE_PORTAL_TARGET_KEY]);
        void chrome.runtime.sendMessage({ type: 'FLUSH_TELEMETRY' });

        renderHelperBanner(
          `✓ Scarner synced ${res.entries.length} official MOT mileage record(s) for ${target.plate}! Closing…`,
          'success'
        );
        setTimeout(() => {
          window.close();
        }, 1600);
      }
    }
  };

  void attemptFillAndCheck();

  const observer = new MutationObserver(() => {
    void attemptFillAndCheck();
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

void initPortalBridge();
