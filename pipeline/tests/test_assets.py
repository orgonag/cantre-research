"""Tests for cantre_pipeline.assets: crossings, structures, stations, diamonds (spec 5.6)."""

from pathlib import Path

import pytest

from cantre_pipeline.anchors import QualifiedAnchor, qualify_anchors
from cantre_pipeline.assets import Asset, ChainPosition, PostedMileage, extract_assets
from cantre_pipeline.audit import AuditRecord
from cantre_pipeline.chains import build_chains
from cantre_pipeline.config import PipelineConfig
from cantre_pipeline.geodesy import LatLon, metres_per_degree
from cantre_pipeline.intervals import Interval, build_intervals
from cantre_pipeline.reader import read_tc_inventory
from cantre_pipeline.validate import load_network
from fixtures.builder import NrwnFixture
from real_data import needs_real_sk, real_sk_paths

CFG = PipelineConfig()
LAT_M = metres_per_degree(52.0)[0]
STEP_M = metres_per_degree(52.0)[1] * 0.01  # one P() step east, metres (about 685)
STEP_MI = STEP_M / 1609.344  # the same in miles (about 0.4257)


def P(i: float, off_m: float = 0.0, lat: float = 52.0) -> LatLon:  # noqa: N802
    """Point ``i`` * 0.01 deg east of (lat, -106), ``off_m`` metres north of the line."""
    return LatLon(round(lat + off_m / LAT_M, 6), round(-106.0 + 0.01 * i, 6))


def base(tmp_path: Path, *, calibrated: bool = True) -> NrwnFixture:
    """Main ``T1`` P0-P4 with two posted crossings (MP 1.0 at P0.5, MP 1.0 + 3 steps at P3.5)."""
    fx = NrwnFixture(tmp_path)
    fx.track("T1", [P(0), P(1), P(2), P(3), P(4)])
    fx.track("SD", [P(0, 30), P(4, 30)], cls="Siding")
    if calibrated:
        fx.crossing("A", P(0.5), "T1", mp=1.0)
        fx.crossing("B", P(3.5), "T1", mp=round(1.0 + 3 * STEP_MI, 2))
    return fx


def run_full(
    fx: NrwnFixture,
) -> tuple[list[Asset], list[AuditRecord]]:
    net = load_network(fx.write(), "sk", CFG)
    chains = build_chains(net, CFG)
    tc = read_tc_inventory(fx.tc_path, "SK")
    anchors, _ = qualify_anchors(net, chains, tc, CFG)
    intervals: list[Interval] = []
    kept: list[QualifiedAnchor] = []
    for ch in chains.chains:
        ivs, k, _ = build_intervals(ch, anchors, CFG)
        intervals += ivs
        kept += k
    out, audit = extract_assets(net, chains, intervals, kept, tc, CFG)
    assert len({a.id for a in out}) == len(out)
    return out, audit


def run(fx: NrwnFixture) -> dict[str, Asset]:
    return {a.id: a for a in run_full(fx)[0]}


def audit_of(fx: NrwnFixture) -> list[tuple[str, str, str, str]]:
    """Audit lines as ``(layer, nid, reason, severity)``, sorted."""
    return sorted((a.layer, a.nid, a.reason, a.severity) for a in run_full(fx)[1])


def one(assets: dict[str, Asset], suffix: str) -> Asset:
    (a,) = [a for a in assets.values() if a.id.endswith("." + suffix)]
    return a


def test_crossing_keeps_posted_and_derived_mileage_separately(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.crossing("X", P(2.0, 5), "T1", mp=1.80)  # posted, but an outlier: not an anchor
    a = one(run(fx), "X")
    assert a.kind == "crossing" and a.layer == "CROSSING"
    assert a.posted == PostedMileage(1.80, "S1", "posted")
    (pos,) = a.positions
    assert pos.derived_mp_start is not None and pos.derived_mp_start != 1.80
    assert pos.derived_mp_start == pytest.approx(1.0 + 1.5 * STEP_MI, abs=0.01)
    assert pos.derived_mp_end == pos.derived_mp_start
    assert pos.residual_m == pytest.approx(5.0, abs=0.05)


def test_unposted_crossing_has_derived_only(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.crossing("X", P(2.0), "T1", mp=None, qualifier="Unknown")
    a = one(run(fx), "X")
    assert a.posted is None
    assert a.positions[0].derived_mp_start == pytest.approx(1.0 + 1.5 * STEP_MI, abs=0.01)


def test_tc_value_is_labelled_and_kept_as_tcmile(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.crossing("X", P(2.0), "T1", mp=None, qualifier="Unknown", tcid=777)
    fx.tc_row(777, mile=1.63, subdivision="Alpha")
    a = one(run(fx), "X")
    assert a.posted == PostedMileage(1.63, "S1", "tc")
    assert a.attrs["tcMile"] == "1.63" and a.attrs["TCID"] == "777"


def test_posted_crossing_with_tc_row_does_not_get_tcmile(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.crossing("X", P(2.0), "T1", mp=1.65, tcid=778)
    fx.tc_row(778, mile=1.66, subdivision="Alpha")
    a = one(run(fx), "X")
    assert a.posted == PostedMileage(1.65, "S1", "posted") and "tcMile" not in a.attrs


def test_unverified_station_and_attributes(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.station(
        "S", P(2.0), "T1", mp=1.6, name="Town", attrs={"STNTYPE": "Passenger", "STNUSR1ENA": "VIA"}
    )
    a = one(run(fx), "S")
    assert (a.kind, a.name) == ("station", "Town")
    assert a.posted == PostedMileage(1.6, "S1", "unverified")
    assert dict(a.attrs) == {"STNENNAME": "Town", "STNTYPE": "Passenger", "STNUSR1ENA": "VIA"}


def test_bridge_line_gets_start_and_end_positions(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.bridge("BR", [P(1.5, 4), P(1.7, 4), P(2.0, 4)], "T1", attrs={"STRUENNAME": "Big Bridge"})
    a = one(run(fx), "BR")
    assert (a.kind, a.name, a.posted) == ("bridge", "Big Bridge", None)
    assert len(a.pts) == 3
    (pos,) = a.positions
    assert 0 < pos.s_start_m < pos.s_end_m
    assert pos.s_end_m - pos.s_start_m == pytest.approx(0.5 * STEP_M, rel=0.02)
    assert pos.derived_mp_start is not None and pos.derived_mp_end is not None
    assert pos.derived_mp_end > pos.derived_mp_start
    assert a.attrs["STRUCTYPE"] == "Bridge"


def test_line_drawn_against_the_chain_is_ordered_by_s(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.bridge("BR", [P(2.0, 4), P(1.5, 4)], "T1")
    (pos,) = one(run(fx), "BR").positions
    assert pos.s_start_m < pos.s_end_m


def test_line_whose_end_is_off_the_track_has_no_position(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.bridge("BR", [P(1.5, 4), P(2.0, 400)], "T1")
    assert one(run(fx), "BR").positions == ()


def test_diamond_gets_a_position_on_each_crossing_chain(tmp_path: Path) -> None:
    fx = NrwnFixture(tmp_path)
    fx.track("E1", [P(0), P(1)])
    fx.track("E2", [P(2), P(1)])  # stored against the chain
    fx.track("N1", [P(1, 500), P(1)], sub=("S2", "Beta"))
    fx.track("N2", [P(1), P(1, -500)], sub=("S2", "Beta"))
    fx.junction("D", P(1), "Diamond")
    fx.junction("W", P(0), "Switch")
    assets = run(fx)
    assert list(assets) == ["JUNCTION.D"]
    d = assets["JUNCTION.D"]
    assert d.kind == "diamond" and d.pts == (P(1),) and d.posted is None
    assert len(d.positions) == 2 and len({p.chain_id for p in d.positions}) == 2
    assert all(p.residual_m == 0 and p.s_start_m == p.s_end_m for p in d.positions)
    assert all(p.derived_mp_start is None for p in d.positions)  # no anchors on these chains
    assert min(p.s_start_m for p in d.positions) > 0  # the node is interior to both chains


def test_diamond_at_a_chain_end_is_found_on_that_end(tmp_path: Path) -> None:
    fx = NrwnFixture(tmp_path)
    fx.track("E1", [P(0), P(1)])
    fx.junction("D", P(0), "Diamond")
    fx.junction("D2", P(1), "Diamond")
    fx.junction("OFF", P(5), "Diamond")
    a = run(fx)
    assert [p.s_start_m for p in a["JUNCTION.D"].positions] == [0.0]
    assert a["JUNCTION.D2"].positions[0].s_start_m > 0
    assert a["JUNCTION.OFF"].positions == ()


def test_culvert_is_not_a_bridge(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.culvert("C", P(2.0, 3), "T1")
    fx.bridge("TN", [P(1.0, 3), P(1.2, 3)], "T1", kind="Tunnel")
    fx.bridge("MB", [P(1.3, 3), P(1.4, 3)], "T1", kind="Moveable Bridge")
    fx.bridge("MV", [P(1.5, 3), P(1.6, 3)], "T1", kind="Movable")
    fx.bridge("UN", [P(1.7, 3), P(1.8, 3)], "T1", kind="Unknown")
    assets = run(fx)
    assert one(assets, "C").kind == "culvert"
    assert one(assets, "TN").kind == "tunnel"
    assert one(assets, "MB").kind == "moveableBridge"
    assert one(assets, "MV").kind == "moveableBridge"
    assert not [a for a in assets if a.endswith(".UN")]  # unknown type: no asset
    assert not [a for a in assets.values() if a.kind == "bridge"]


def test_asset_outside_any_interval_has_null_derived_mp(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.crossing("OUT", P(3.9), "T1", mp=None, qualifier="Unknown")  # beyond anchor B
    fx.crossing("IN", P(2.0), "T1", mp=None, qualifier="Unknown")
    a = run(fx)
    assert one(a, "OUT").positions[0].derived_mp_start is None
    assert one(a, "IN").positions[0].derived_mp_start is not None


def test_uncalibrated_chain_has_positions_but_no_derived_mp(tmp_path: Path) -> None:
    fx = base(tmp_path, calibrated=False)
    fx.crossing("X", P(2.0), "T1", mp=None, qualifier="Unknown")
    a = one(run(fx), "X")
    assert len(a.positions) == 1 and a.positions[0].derived_mp_start is None


def test_siding_crossing_has_no_position_and_unit_mismatch_has_no_posted(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.crossing("SC", P(2.0, 30), "SD", mp=1.5, track_class="Siding")
    fx.crossing("KM", P(2.0), "T1", mp=3.0, unit="Kilometre")
    a = run(fx)
    assert one(a, "SC").positions == ()
    assert one(a, "KM").posted is None and len(one(a, "KM").positions) == 1


def test_sentinel_attributes_are_omitted(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.crossing(
        "X",
        P(2.0),
        "T1",
        mp=None,
        qualifier="Unknown",
        attrs={"LEVELCROSS": "At Grade", "ROADCLASS": "-1"},
    )
    a = one(run(fx), "X")
    assert dict(a.attrs) == {"LEVELCROSS": "At Grade"}
    assert a.name is None


def test_duplicate_nids_get_distinct_stable_ids(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.crossing("D", P(1.0), "T1", mp=None, qualifier="Unknown")
    fx.crossing("D", P(2.0), "T1", mp=None, qualifier="Unknown")
    ids = sorted(a for a in run(fx) if a.startswith("CROSSING.D"))
    assert ids == ["CROSSING.D", "CROSSING.D~1"]


def test_extraction_is_independent_of_record_order(tmp_path: Path) -> None:
    def build(sub: str, order: list[int]) -> list[Asset]:
        fx = base(tmp_path / sub)
        for n in order:
            fx.crossing(f"X{n}", P(1 + n * 0.3), "T1", mp=None, qualifier="Unknown")
        return run_full(fx)[0]

    assert build("a", [0, 1, 2]) == build("b", [2, 0, 1])


def test_diamond_node_interior_to_a_segment_is_found(tmp_path: Path) -> None:
    fx = NrwnFixture(tmp_path)
    fx.track("E", [P(0), P(1), P(2)])  # P1 is an interior vertex of the only segment
    fx.junction("D", P(1), "Diamond")
    fx.junction("D2", P(1.5), "Diamond")  # on the segment but not at a vertex: unpositioned
    a = run(fx)
    (pos,) = a["JUNCTION.D"].positions
    assert pos.s_start_m == pytest.approx(STEP_M, rel=1e-3) and pos.residual_m == 0
    assert a["JUNCTION.D2"].positions == ()


def test_line_with_ends_on_two_chains_is_unpositioned_and_audited(tmp_path: Path) -> None:
    fx = NrwnFixture(tmp_path)
    # Two disjoint segments share one NID (allowed, Decision 1), so they form two chains.
    fx.track("A1", [P(0), P(1)], nid="N")
    fx.track("A2", [P(3), P(4)], nid="N")
    fx.bridge("BR", [P(0.5, 2), P(3.5, 2)], "N")
    assert one(run(fx), "BR").positions == ()
    lines = [a for a in run_full(fx)[1] if a.reason == "ASSET_UNPOSITIONED"]
    assert [(a.layer, a.nid, a.severity) for a in lines] == [("STRUCTURE_1", "BR", "info")]
    assert "ends on different chains" in lines[0].detail


def test_unpositioned_causes_are_in_the_audit_detail(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.crossing("SC", P(2.0, 30), "SD", mp=1.5, track_class="Siding")
    fx.bridge("BR", [P(1.5, 4), P(2.0, 400)], "T1")
    fx.junction("D", P(9), "Diamond")
    lines = {a.nid: a for a in run_full(fx)[1] if a.reason == "ASSET_UNPOSITIONED"}
    assert set(lines) == {"SC", "BR", "D"}
    assert "TRACK_NOT_CHAINED" in lines["SC"].detail
    assert "end vertex not projectable" in lines["BR"].detail
    assert "no chain" in lines["D"].detail


def test_unknown_structure_unit_and_duplicate_nid_are_audited(tmp_path: Path) -> None:
    fx = base(tmp_path)
    fx.bridge("UN", [P(1.7, 3), P(1.8, 3)], "T1", kind="Unknown")
    fx.crossing("KM", P(2.0), "T1", mp=3.0, unit="Kilometre")
    fx.crossing("D", P(1.0), "T1", mp=None, qualifier="Unknown")
    fx.crossing("D", P(2.5), "T1", mp=None, qualifier="Unknown")
    got = audit_of(fx)
    assert ("STRUCTURE_1", "UN", "UNKNOWN_DOMAIN_VALUE", "rejected") in got
    assert ("CROSSING", "KM", "UNIT_NOT_MILE", "info") in got
    assert ("CROSSING", "D", "DUPLICATE_NID", "info") in got
    detail = [a.detail for a in run_full(fx)[1] if a.reason == "DUPLICATE_NID"]
    assert detail == ["asset renamed to CROSSING.D~1"]


def test_dataclass_defaults() -> None:
    assert PostedMileage(1.0, "S").tier == "posted"
    assert ChainPosition("c", 0.0, 1.0, 0.0, None, None).residual_m == 0.0


@needs_real_sk
def test_real_sk_asset_invariants() -> None:  # pragma: no cover - env-gated
    shp, csv_path = real_sk_paths()
    net = load_network(shp, "sk", CFG)
    chains = build_chains(net, CFG)
    tc = read_tc_inventory(csv_path, "SK")
    anchors, _ = qualify_anchors(net, chains, tc, CFG)
    intervals: list[Interval] = []
    kept: list[QualifiedAnchor] = []
    for ch in chains.chains:
        ivs, k, _ = build_intervals(ch, anchors, CFG)
        intervals += ivs
        kept += k
    assets, audit = extract_assets(net, chains, intervals, kept, tc, CFG)
    assert assets
    unpos = {(a.layer, a.nid) for a in audit if a.reason == "ASSET_UNPOSITIONED"}
    assert unpos == {(a.layer, a.id.split(".", 1)[1]) for a in assets if not a.positions}
    ak = {(a.chain_id, a.id): a for a in kept}
    spans: dict[str, list[tuple[float, float]]] = {}
    for iv in intervals:
        lo, hi = ak[(iv.chain_id, iv.anchor_ids[0])], ak[(iv.chain_id, iv.anchor_ids[-1])]
        spans.setdefault(iv.chain_id, []).append((lo.s_m, hi.s_m))
    for a in assets:
        assert a.kind != "bridge" or a.attrs.get("STRUCTYPE") == "Bridge"
        for p in a.positions:
            assert p.residual_m <= CFG.anchor_max_residual_m
            for s, mp in ((p.s_start_m, p.derived_mp_start), (p.s_end_m, p.derived_mp_end)):
                inside = any(lo <= s <= hi for lo, hi in spans.get(p.chain_id, []))
                assert (mp is not None) == inside


def test_diamond_at_a_join_that_differs_by_one_microdegree_is_found_once(tmp_path: Path) -> None:
    """The chain keeps segment a's join vertex; segment b's own end differs by 1 microdegree."""
    fx = NrwnFixture(tmp_path)
    fx.track("a", [P(0), LatLon(52.00000049, -105.99)])
    fx.track("b", [LatLon(52.00000051, -105.99), P(2)])
    fx.junction("D", LatLon(52.00000049, -105.99), "Diamond")
    (diamond,) = run(fx).values()
    (chain,) = {p.chain_id for p in diamond.positions}
    assert len(diamond.positions) == 1 and chain  # one vertex, not one per segment end
    assert 0 < diamond.positions[0].s_start_m < 1000


def test_diamond_at_the_end_that_the_chain_left_out_has_a_milepost(tmp_path: Path) -> None:
    """As above, but recorded on segment b's end, whose coordinate is no vertex of the chain."""
    fx = NrwnFixture(tmp_path)
    fx.track("a", [P(0), LatLon(52.00000049, -105.99)])
    fx.track("b", [LatLon(52.00000051, -105.99), P(2)])
    fx.crossing("A", P(0), "a", mp=1.0)
    fx.crossing("B", P(2), "b", mp=round(1.0 + 2 * STEP_MI, 2))
    fx.junction("D", LatLon(52.00000051, -105.99), "Diamond")
    (position,) = one(run(fx), "D").positions
    assert position.derived_mp_start == pytest.approx(1.0 + STEP_MI, abs=0.01)


def test_run_direction_compares_both_ends_of_the_segment() -> None:
    from cantre_pipeline.assets import _runs_along_chain

    a, b = LatLon(52.0, -106.0), LatLon(52.0, -105.99)
    assert _runs_along_chain(a, b, (a, b))
    assert not _runs_along_chain(a, b, (b, a))
    nudged = LatLon(52.000001, -106.0)  # the chain's join vertex, 1 microdegree off the segment's
    assert _runs_along_chain(nudged, b, (a, b))
    assert not _runs_along_chain(nudged, b, (b, a))
    assert _runs_along_chain(a, a, (a, a))  # a closed segment counts as forward
