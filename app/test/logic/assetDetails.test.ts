import { afterEach, describe, expect, it } from 'vitest';
import type { NetworkAsset } from '@cantre/core';
import type { AssetDetails } from '@cantre/data-client';
import {
  assetRow,
  assetTitle,
  featureFields,
  featureLocations,
  kindText,
} from '../../src/logic/assetDetails.js';
import { setLang } from '../../src/i18n/index.js';
import { chain, net, ORIGIN } from './netfixture.js';
const a = chain('a', 'wilkie', 'Wilkie', 0, 1000);
const b = chain('b', 'other', 'Other', 0, 1000);
const network = net({ chains: [a, { ...a, id: 'a#2' }, b] });
const asset: NetworkAsset = {
  id: 'crossing',
  kind: 'crossing',
  name: null,
  at: ORIGIN,
  posted: { mp: 4.44, subdivisionNid: 'wilkie', tier: 'posted' },
  positions: [{ chainId: 'a', sM: 500, residualM: 2, derivedMp: 4.441 }],
};
afterEach(() => {
  setLang('en');
});
describe('readable feature facts', () => {
  it('uses plain labels without changing public source values or inventing missing fields', () => {
    const fields = featureFields([
      ['CROSACCES', 'Private'],
      ['WARNINGSYS', 'Unknown'],
      ['TCID', '00123'],
      ['ROADCLASS', 'None'],
      ['STNENNAME', ''],
      ['TCID', '-1'],
      ['FUTURE', 'value'],
    ]);
    expect(fields).toEqual([
      { key: 'CROSACCES', label: 'Access', value: 'Private', coded: true, meaning: null },
      { key: 'WARNINGSYS', label: 'Warning system', value: 'Unknown', coded: true, meaning: null },
      { key: 'TCID', label: 'Transport Canada ID', value: '00123', coded: false, meaning: null },
    ]);
    setLang('fr');
    expect(featureFields([['CROSACCES', 'Private']])[0]?.label).toBe('Accès');
  });
  it('resolves subdivision names and keeps published and calculated mileposts separate', () => {
    expect(featureLocations(asset, network)).toEqual([
      {
        key: 'wilkie',
        subdivision: 'Wilkie',
        mileposts: [
          { value: 4.44, label: 'Published milepost' },
          { value: 4.441, label: 'Calculated milepost' },
        ],
      },
    ]);
  });
  it('keeps different routes and multiple calculated mileposts distinct', () => {
    const locations = featureLocations(
      {
        ...asset,
        positions: [
          ...asset.positions,
          ...asset.positions,
          { chainId: 'b', sM: 100, residualM: 1, derivedMp: 20 },
          { chainId: 'b', sM: 200, residualM: 1, derivedMp: 21 },
        ],
      },
      network,
    );
    expect(locations).toHaveLength(2);
    expect(locations[0]?.mileposts).toHaveLength(2);
    expect(locations[1]).toEqual({
      key: 'other',
      subdivision: 'Other',
      mileposts: [
        { value: 20, label: 'Calculated milepost' },
        { value: 21, label: 'Calculated milepost' },
      ],
    });
  });
  it('does not guess a subdivision or mileage when associations are missing', () => {
    expect(featureLocations({ ...asset, posted: null, positions: [] }, network)).toEqual([]);
    expect(
      featureLocations(
        {
          ...asset,
          posted: null,
          positions: [{ chainId: 'absent', sM: 0, residualM: 0, derivedMp: null }],
        },
        network,
      ),
    ).toEqual([{ key: 'absent', subdivision: 'Not recorded', mileposts: [] }]);
    expect(featureLocations(asset, net())[0]?.subdivision).toBe('Not recorded');
    // On record, but the source has no name for it.
    const nameless = {
      ...network,
      chains: network.chains.map((c) => ({ ...c, subdivisionName: 'None' })),
    };
    expect(featureLocations(asset, nameless).map((l) => l.subdivision)).toEqual(
      featureLocations(asset, nameless).map(() => 'Unnamed line'),
    );
  });
  it('labels TC and unverified mileage without upgrading the evidence', () => {
    for (const [tier, label] of [
      ['tc', 'Transport Canada milepost'],
      ['unverified', 'Unverified source milepost'],
    ] as const)
      expect(
        featureLocations(
          { ...asset, posted: { mp: 0, subdivisionNid: 'wilkie', tier } },
          network,
        )[0]?.mileposts[0],
      ).toEqual({ value: 0, label });
  });
});

describe('what an asset is called', () => {
  const recorded = (attrs: Record<string, string>): AssetDetails => ({
    crossing: { layer: 'CROSSING', attrs },
  });
  const crossing = (LEVELCROSS: string, CROSSINTYP: string) =>
    kindText(asset, recorded({ LEVELCROSS, CROSSINTYP }));

  // The NRWN feature catalogue (2012), CrossingLevel: Over is "Track passes over the
  // infrastructure", Under is "Track passes under the infrastructure".
  it('says "level crossing" only where the track and the road meet', () => {
    expect(crossing('At Grade', 'Road')).toBe('Level crossing');
    expect(crossing('At Grade', 'Trail')).toBe('Level crossing with a trail');
    expect(crossing('Over', 'Road')).toBe('Track over a road');
    expect(crossing('Under', 'Road')).toBe('Track under a road');
    expect(crossing('Over', 'Hydrographic')).toBe('Track over water');
    expect(crossing('Under', 'Track')).toBe('Track under another track');
    expect(crossing('Over', 'Other')).toBe('Track over another feature');
    setLang('fr');
    expect(crossing('At Grade', 'Road')).toBe('Passage à niveau');
    expect(crossing('Over', 'Hydrographic')).toBe("Voie au-dessus d'un cours d'eau");
  });
  it('stays neutral while the record is missing or gives a level it does not know', () => {
    expect(kindText(asset, null)).toBe('Crossing');
    expect(kindText(asset, {})).toBe('Crossing');
    expect(crossing('Combination', 'Road')).toBe('Crossing');
    expect(kindText({ ...asset, kind: 'tunnel' }, null)).toBe('Tunnel');
  });
  it('is titled by its own name, the road it crosses or the route number', () => {
    const road = { LEVELCROSS: 'Under', CROSSINTYP: 'Road', ROUTENUMBE: '62' };
    expect(assetTitle(asset, recorded({ ...road, CROSSTYPNM: 'Rue Exemple' }))).toBe('Rue Exemple');
    expect(assetTitle(asset, recorded(road))).toBe('Route 62');
    expect(assetTitle(asset, null)).toBe('Crossing');
    expect(assetTitle({ ...asset, kind: 'station', name: 'Exampleville' }, null)).toBe(
      'Exampleville',
    );
  });
  it('is listed with its kind, subdivision and milepost, so rows can be told apart', () => {
    const named = recorded({ LEVELCROSS: 'Over', CROSSINTYP: 'Road', CROSSTYPNM: 'Main Street' });
    expect(assetRow(asset, network, named)).toBe(
      'Main Street · Track over a road · Wilkie · MP 4.44',
    );
    expect(assetRow({ ...asset, posted: null }, network, null)).toBe(
      'Crossing · Wilkie · calculated MP 4.44',
    );
    const unverified = {
      ...asset,
      posted: { mp: 4.4, subdivisionNid: 'wilkie', tier: 'unverified' },
    };
    expect(assetRow(unverified as NetworkAsset, network, null)).toBe(
      'Crossing · Wilkie · posted MP 4.4 (unverified)',
    );
    expect(assetRow({ ...asset, posted: null, positions: [] }, network, null)).toBe('Crossing');
    setLang('fr');
    expect(assetRow(asset, network, named)).toBe(
      "Main Street · Voie au-dessus d'une route · Wilkie · PM 4,44",
    );
  });
  it('explains the warning codes beside the published value', () => {
    const meaning = (code: string) => featureFields([['WARNINGSYS', code]])[0];
    expect(meaning('FLBG')).toMatchObject({
      value: 'FLBG',
      meaning: 'Flashing lights, bell and gates',
    });
    expect(meaning('SRCS')?.meaning).toBe('Standard reflective railway crossing sign');
    expect(meaning('Something new')?.meaning).toBeNull();
    setLang('fr');
    expect(meaning('FLB')).toMatchObject({ value: 'FLB', meaning: 'Feux clignotants et cloches' });
  });
});
