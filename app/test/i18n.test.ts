import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MATCH_REASONS, MATCH_STATUSES } from '@cantre/core';
import {
  CATALOGUES,
  DATA_CLIENT_CODES,
  catalogueMeta,
  getLang,
  setLang,
  t,
} from '../src/i18n/index.js';

const keys = (lang: 'en' | 'fr'): string[] => Object.keys(CATALOGUES[lang]).sort();

describe('message catalogue', () => {
  it('has identical key sets in EN and FR', () => {
    expect(keys('fr')).toEqual(keys('en'));
  });

  it('has a message for every match reason, match status and data-client error code', () => {
    for (const lang of ['en', 'fr'] as const) {
      for (const r of MATCH_REASONS) {
        expect(Object.keys(CATALOGUES[lang]), `${lang} reason.${r}`).toContain(`reason.${r}`);
      }
      for (const s of MATCH_STATUSES) {
        expect(Object.keys(CATALOGUES[lang]), `${lang} status.${s}`).toContain(`status.${s}`);
      }
      for (const c of DATA_CLIENT_CODES) {
        expect(Object.keys(CATALOGUES[lang]), `${lang} error.${c}`).toContain(`error.${c}`);
      }
    }
    expect([...DATA_CLIENT_CODES].sort()).toEqual([
      'FETCH_FAILED',
      'HASH_MISMATCH',
      'MANIFEST_INVALID',
      'NOT_INSTALLED',
      'STORAGE_FAILED',
      'UNSUPPORTED_BROWSER',
      'UNSUPPORTED_FORMAT',
    ]);
  });

  it('has no empty value in either language', () => {
    for (const lang of ['en', 'fr'] as const) {
      for (const [k, v] of Object.entries(CATALOGUES[lang])) {
        expect(v.trim().length, `${lang} ${k}`).toBeGreaterThan(0);
      }
    }
  });

  it('marks French as needing native review and English as the source', () => {
    expect(catalogueMeta('fr').reviewStatus).toBe('needs native review');
    expect(catalogueMeta('en').reviewStatus).not.toBe('needs native review');
  });

  it('uses the same {placeholders} in EN and FR for every message', () => {
    const holes = (s: string): string[] => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const k of keys('en')) {
      expect(holes(CATALOGUES.fr[k as keyof typeof CATALOGUES.fr]), k).toEqual(
        holes(CATALOGUES.en[k as keyof typeof CATALOGUES.en]),
      );
    }
  });

  // A message no screen shows is worse than untidy: the text explaining who sees the map area once
  // sat on a screen the app no longer opened, while the tests still checked its wording.
  it('has no message that the app never uses', () => {
    const root = new URL('../src/', import.meta.url);
    const source = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8'))
      .join('\n');
    const literal = new Set(
      [...source.matchAll(/['"`]([a-zA-Z]+(?:\.\w+)+)['"`]/g)].map((match) => match[1]),
    );
    // Families built from a code, such as t(`reason.${code}`).
    const families = [...source.matchAll(/`([a-zA-Z.]+\.)\$\{/g)].map((match) => match[1] ?? '');
    expect(families).toContain('reason.');
    const unused = keys('en').filter(
      (key) => !literal.has(key) && !families.some((family) => key.startsWith(family)),
    );
    expect(unused).toEqual([]);
  });

  // Canadian French has a space before a colon. It must not break, or the colon starts a line.
  it('keeps the French colon on the line of its word, and one kind of apostrophe', () => {
    const texts = Object.values(CATALOGUES.fr);
    expect(texts.filter((text) => / :/.test(text))).toEqual([]);
    expect(texts.filter((text) => /[^\s\u00a0]:(?!\/\/)/.test(text))).toEqual([]);
    expect(texts.filter((text) => text.includes('\u2019'))).toEqual([]);
  });

  // Two words for one thing read as two things.
  it('has one word for each thing', () => {
    const wrong = { en: /basemap|anchors/i, fr: /trajet|tronçon|repère|fond de carte/i };
    for (const lang of ['en', 'fr'] as const) {
      expect(Object.values(CATALOGUES[lang]).filter((text) => wrong[lang].test(text))).toEqual([]);
    }
  });

  it('shortens milepost to MP in English and point milliaire to PM in French', () => {
    expect(Object.values(CATALOGUES.en).filter((text) => /\bPM\b/.test(text))).toEqual([]);
    expect(Object.values(CATALOGUES.fr).filter((text) => /\bMP\b/.test(text))).toEqual([]);
  });

  it('keeps the disclaimer footer in both languages (D7)', () => {
    expect(CATALOGUES.en['app.footer']).toBe(
      'Research software. Not for safety, operations or track access.',
    );
    expect(CATALOGUES.fr['app.footer'].length).toBeGreaterThan(10);
  });
});

describe('Task 7 text', () => {
  // docs/DATA-LICENSES.md promises this in Layers and About; Settings must not contradict it.
  it('says who sees the area shown wherever roads and places are explained', () => {
    const where = { en: 'roughly where you are', fr: "à peu près l'endroit où vous êtes" };
    for (const lang of ['en', 'fr'] as const) {
      for (const key of ['map.basemap.on', 'about.sources.basemap', 'settings.storage'] as const) {
        expect(CATALOGUES[lang][key], `${lang} ${key}`).toContain('OpenFreeMap');
        expect(CATALOGUES[lang][key], `${lang} ${key}`).toContain(where[lang]);
      }
    }
  });

  it('never says that no location leaves the device', () => {
    for (const lang of ['en', 'fr'] as const) {
      expect(CATALOGUES[lang]['about.methods.strict']).toMatch(/not send your GPS|n'envoie pas/);
      expect(CATALOGUES[lang]['boundary.body']).not.toMatch(/anywhere|nulle part/);
    }
  });

  // The large number is the nearest main line with mileage at any distance, not a chosen track.
  it('explains the large number in About, apart from the stricter match', () => {
    const says = {
      en: ['reference milepost', 'however far away', 'Position details'],
      fr: ['point milliaire de référence', 'quelle que soit la distance', 'Détails de position'],
    };
    for (const lang of ['en', 'fr'] as const) {
      for (const part of says[lang]) {
        expect(
          CATALOGUES[lang]['about.methods.body'] + CATALOGUES[lang]['about.methods.strict'],
        ).toContain(part);
      }
    }
  });

  // All crossings shown are NRWN records; Transport Canada adds mileposts to some of them.
  it('credits each source with what it supplies', () => {
    expect(CATALOGUES.en['about.sources.nrwn']).toContain('crossings');
    expect(CATALOGUES.en['about.sources.tc']).toMatch(/mileposts for some crossings/);
    // Not "passages à niveau": they also include bridges over and under the track.
    expect(CATALOGUES.fr['about.sources.nrwn']).toContain('croisements');
    expect(CATALOGUES.fr['about.sources.tc']).toMatch(/[Pp]oints milliaires .*certains passages/);
  });

  // The licence prescribes both sentences word for word (checked on 2026-12-24).
  it('carries the Open Government Licence sentence verbatim in both languages', () => {
    expect(CATALOGUES.en['map.attribution.ogl']).toBe(
      'Contains information licensed under the Open Government Licence – Canada',
    );
    expect(CATALOGUES.fr['map.attribution.ogl']).toBe(
      "Contient de l'information visée par la Licence du gouvernement ouvert – Canada",
    );
  });

  it('puts the size in the download button in both languages', () => {
    for (const lang of ['en', 'fr'] as const) {
      expect(CATALOGUES[lang]['offline.redownload']).toContain('{size}');
      expect(CATALOGUES[lang]['offline.update']).toContain('{size}');
    }
  });

  it('has a message for every code the download screens can show', () => {
    for (const code of ['INVALID_SNAPSHOT', 'UNEXPECTED']) {
      expect(Object.keys(CATALOGUES.en)).toContain(`error.${code}`);
    }
  });
});

describe('t()', () => {
  it('reads the active language and switches', () => {
    setLang('en');
    expect(getLang()).toBe('en');
    const en = t('status.STALE');
    setLang('fr');
    expect(getLang()).toBe('fr');
    expect(t('status.STALE')).not.toBe(en);
    setLang('en');
  });

  it('fills {placeholders} and leaves an unknown one visible', () => {
    setLang('en');
    expect(t('data.version', { version: 'v1' })).toContain('v1');
    expect(t('data.version', {})).toContain('{version}');
  });
});
