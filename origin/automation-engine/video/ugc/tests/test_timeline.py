"""Unit tests for the pure parts of the AudioPerformanceTimeline (run in the Docker build, not on the Mac)."""
import numpy as np, timeline as T

def test_visemes_follow_pronunciation_classes():
    assert [T.viseme_of(p) for p in ("p", "b", "m")] == ["closed"] * 3
    assert T.viseme_of("f") == T.viseme_of("v") == "labiodental"
    assert T.viseme_of("uː") == "rounded" and T.viseme_of("ø") == "rounded"
    assert T.viseme_of("a") == "open" and T.viseme_of("i") == "spread"
    assert T.viseme_of("ʁ") == "back" and T.viseme_of("ð") == "tongue"
    assert T.viseme_of("☃") == "other"            # unknown never becomes "open"

def test_vad_bridges_short_gaps_and_drops_blips():
    db = np.full(40, -80.0); db[5:15] = -20; db[16:30] = -20; db[35] = -20
    v = T.vad(db)
    assert v[5:30].all()                           # 1-frame gap bridged
    assert not v[35]                               # single-frame blip removed
    assert not v[:5].any() and not v[31:].any()

def test_runs():
    m = np.array([0, 0, 1, 1, 1, 0, 1], bool)
    assert T.runs(m, True) == [(2, 5), (6, 7)] and T.runs(m, False) == [(0, 2), (5, 6)]

def test_script_mismatch_is_reported_not_forced():
    words = [["hej", 0, .3], ["med", .3, .5], ["dig", .5, .8]]
    assert T.word_check(words, "Hej med dig.") == (False, 1.0)
    bad, r = T.word_check(words, "Noget helt andet bliver sagt her")
    assert bad and r < 0.75

def test_emotion_rows_are_distributions_and_calm_is_neutral():
    ar = np.array([0.2, 0.35, 0.5, 0.7, 0.95]); em = np.array([0, 0, 1, 1, 0])
    e = T.emotion_sequence(ar, em)
    assert e.shape == (5, 8) and np.allclose(e.sum(1), 1) and (e >= 0).all()
    assert e[0, T.EMO.index("Neutral")] == 1                       # calm: fully neutral
    assert e[4, T.EMO.index("Happy")] > e[2, T.EMO.index("Happy")]  # more aroused: more expressive
    assert e[:, [0, 1, 2, 5, 7]].sum() == 0                         # never angry/disgust/fear/sad/contempt

def test_energy_of_a_frame_past_the_end_is_silence_not_nan():
    sr = 48000; w = np.full(int(sr * 0.1), 0.1, np.float32)     # 2.5 frames of sound, asked for 4 frames
    db = T.frame_energy_db(w, sr, 4)
    assert np.isfinite(db).all() and db[3] == -100.0
    assert T.vad(np.array([-80.0] * 5 + [-20.0] * 10 + [np.nan])).sum() == 10  # a NaN never switches the VAD off
