"""Short test clip for the 3D studio + narrator voice (original sample story)."""
from pathlib import Path

from . import anim
from .common import WORK, load_config

CAST = {
    "darman": {"skin": "#e2b38a", "hair": "short", "hairColor": "#2a1d14", "mustache": True, "shirt": "#5f6b3a",
               "pants": "#3a3226", "hat": "caping", "scarf": "#b5643a"},
    "sumi": {"skin": "#f0c8a0", "hair": "bun", "hairColor": "#1e1510", "shirt": "#a8465a", "sarong": "#6b3a5a"},
    "anak": {"skin": "#f0c8a0", "hair": "short", "hairColor": "#2a1d14", "shirt": "#e0a33a", "pants": "#3a5a8a", "age": "child"},
}

BEATS = [
    {"narasi": "Malam itu hujan turun deras. Darman berdiri di depan rumahnya sendiri, tapi dia tidak berani mengetuk pintu.",
     "shot": {"setting": "under_window", "time": "night", "weather": "rain",
              "characters": [{"id": "darman", "x": 0, "z": 2.2, "facing": 0, "expression": "sad", "action": "grip_stick"}],
              "camera": {"shot": "close", "target": "darman", "move": "push_in"}}},
    {"narasi": "Semua ini berawal sepuluh tahun sebelumnya.",
     "shot": {"setting": "village", "time": "day",
              "characters": [{"id": "darman", "x": 1.6, "z": -0.2, "expression": "happy", "action": "talk"},
                             {"id": "sumi", "x": 2.7, "z": -0.2, "expression": "happy", "action": "stand"}],
              "camera": {"shot": "wide", "move": "pan"}}},
    {"narasi": "Darman berkata, aku mau merantau, Sum. Nanti aku pulang bawa uang.",
     "shot": {"setting": "house_front", "time": "day",
              "characters": [{"id": "darman", "x": -0.7, "z": 0.8, "facing": 25, "expression": "neutral", "action": "talk"},
                             {"id": "sumi", "x": 0.8, "z": 0.8, "facing": -25, "expression": "worried", "action": "stand"}],
              "camera": {"shot": "medium", "move": "push_in"}}},
    {"narasi": "Sumi hanya menjawab pelan. Jangan lama-lama, ya.",
     "shot": {"setting": "house_front", "time": "day",
              "characters": [{"id": "sumi", "x": 0, "z": 0.8, "expression": "crying", "action": "talk"}],
              "camera": {"shot": "close", "target": "sumi", "move": "push_in"}}},
    {"narasi": "Pagi harinya, Darman berjalan ke pelabuhan. Dia tidak tahu, perjalanan itu akan mengubah segalanya.",
     "shot": {"setting": "harbor", "time": "dusk",
              "characters": [{"id": "darman", "x": -3, "to_x": 2.5, "z": 0, "expression": "worried", "action": "walk"}],
              "camera": {"shot": "medium", "target": "darman", "move": "static"}}},
]


def main():
    cfg = load_config()
    out = anim.build(cfg, BEATS, CAST, WORK / "uji-studio")
    print("OK", out, anim.duration(out))


if __name__ == "__main__":
    main()
