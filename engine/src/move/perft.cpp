#include "move/perft.h"
#include "move/movegen.h"

namespace chess {

// Built on generate_legal_moves, the generator search and UCI use, so the perft gate verifies the code games depend on
uint64_t perft(Position& pos, int depth) noexcept {
    if (depth <= 0) return 1ULL;

    const MoveList moves = generate_legal_moves(pos);
    if (depth == 1) return moves.size();

    uint64_t nodes = 0;
    for (const auto& m : moves) {
        UndoState undo;
        pos.make_move(m, undo);
        nodes += perft(pos, depth - 1);
        pos.unmake_move(undo);
    }
    return nodes;
}

PerftResults perft_divide(Position& pos, int depth) noexcept {
    PerftResults results{};
    if (depth <= 0) {
        results.nodes = 1;
        return results;
    }

    for (const auto& m : generate_legal_moves(pos)) {
        UndoState undo;
        pos.make_move(m, undo);
        const uint64_t sub_nodes = perft(pos, depth - 1);
        pos.unmake_move(undo);
        results.divide.emplace_back(m, sub_nodes);
        results.nodes += sub_nodes;
    }
    return results;
}

} // namespace chess
