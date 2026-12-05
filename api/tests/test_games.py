import tempfile
import unittest
from pathlib import Path

import chess

from app.engine import Score
from app.games import GameStore


class GameStoreTest(unittest.TestCase):
    def test_games_survive_reopening(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = str(Path(tmp) / "games.sqlite3")
            store = GameStore(path)
            first = store.create(chess.BLACK, 3, chess.Board("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"))
            first.board.push_uci("d1d8")
            first.evaluation = Score(cp=None, mate=1)
            store.save(first)
            second = store.create(chess.WHITE, 5, chess.Board())
            second.board.push_uci("e2e4")
            second.resigned = True
            store.save(second)
            store.close()

            store = GameStore(path)
            self.addCleanup(store.close)
            first, second = store.get(1), store.get(2)
            assert first is not None and second is not None
            self.assertEqual((first.player_color, first.level, first.evaluation), (chess.BLACK, 3, Score(None, 1)))
            self.assertEqual(first.status(), ("checkmate", "1-0"))
            self.assertEqual(first.start_fen, "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1")
            self.assertEqual(second.board.move_stack, [chess.Move.from_uci("e2e4")])
            self.assertEqual(second.status(), ("resigned", "0-1"))
            self.assertIsNone(second.evaluation)
            self.assertEqual(sorted(g.id for g in store.all()), [1, 2])
            self.assertEqual(store.create(chess.WHITE, 1, chess.Board()).id, 3)
            store.close()  # Before the temp dir is removed (Windows locks open files)


if __name__ == "__main__":
    unittest.main()
