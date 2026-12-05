import tempfile
import unittest
from pathlib import Path

import chess

from app.engine import Score
from app.games import UNPLAYED_TTL, GameStore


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
            first, second = store.get(first.id), store.get(second.id)
            assert first is not None and second is not None
            self.assertEqual((first.player_color, first.level, first.evaluation), (chess.BLACK, 3, Score(None, 1)))
            self.assertEqual(first.status(), ("checkmate", "1-0"))
            self.assertEqual(first.start_fen, "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1")
            self.assertEqual(second.board.move_stack, [chess.Move.from_uci("e2e4")])
            self.assertEqual(second.status(), ("resigned", "0-1"))
            self.assertIsNone(second.evaluation)
            self.assertNotIn(store.create(chess.WHITE, 1, chess.Board()).id, (first.id, second.id))
            store.close()  # Before the temp dir is removed (Windows locks open files)

    def test_unplayed_games_are_deleted_after_a_day(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = str(Path(tmp) / "games.sqlite3")
            store = GameStore(path)
            old_unplayed = store.create(chess.BLACK, 1, chess.Board())
            old_unplayed.board.push_uci("e2e4")  # Only the engine's first move
            old_played = store.create(chess.WHITE, 1, chess.Board())
            old_played.board.push_uci("e2e4")
            old_played.board.push_uci("e7e5")
            new_unplayed = store.create(chess.WHITE, 1, chess.Board())
            for game in (old_unplayed, old_played):
                game.created -= 2 * UNPLAYED_TTL
            for game in (old_unplayed, old_played, new_unplayed):
                store.save(game)
            store.close()

            store = GameStore(path)
            self.addCleanup(store.close)
            self.assertIsNone(store.get(old_unplayed.id))
            self.assertIsNotNone(store.get(old_played.id))
            self.assertIsNotNone(store.get(new_unplayed.id))  # Too recent to count as abandoned
            store.close()  # Before the temp dir is removed (Windows locks open files)

    def test_threefold_draw_only_after_the_third_repetition(self):
        store = GameStore()
        self.addCleanup(store.close)
        game = store.create(chess.WHITE, 1, chess.Board())
        for uci in ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1"]:
            game.board.push_uci(uci)
        self.assertEqual(game.status(), ("active", None))  # Black could claim, but has not repeated yet
        game.board.push_uci("f6g8")
        self.assertEqual(game.status(), ("threefold_repetition", "1/2-1/2"))


if __name__ == "__main__":
    unittest.main()
