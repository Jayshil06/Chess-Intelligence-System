#pragma once

#include "board/types.h"
#include "board/bitboard.h"
#include <array>
#include <cstdint>
#if defined(__BMI2__)
#include <immintrin.h>
#endif

namespace chess {
namespace attacks {

namespace detail {

// Directions 0-3 run toward higher square indices, 4-7 toward lower ones
enum Direction : int { North, East, NorthEast, NorthWest, South, West, SouthEast, SouthWest };
constexpr int DIR_FILE[8] = {0, 1, 1, -1, 0, -1, 1, -1};
constexpr int DIR_RANK[8] = {1, 0, 1, 1, -1, 0, -1, -1};

consteval std::array<std::array<Bitboard, NUM_SQUARES>, 8> init_rays() {
    std::array<std::array<Bitboard, NUM_SQUARES>, 8> rays{};
    for (int d = 0; d < 8; ++d) {
        for (int sq = 0; sq < NUM_SQUARES; ++sq) {
            for (int f = sq % 8 + DIR_FILE[d], r = sq / 8 + DIR_RANK[d];
                 f >= 0 && f < 8 && r >= 0 && r < 8; f += DIR_FILE[d], r += DIR_RANK[d]) {
                rays[d][sq] |= 1ULL << (r * 8 + f);
            }
        }
    }
    return rays;
}

inline constexpr auto RAYS = init_rays();

constexpr Bitboard ray_attacks(int dir, size_t sq, Bitboard blockers) noexcept {
    Bitboard ray = RAYS[dir][sq];
    if (Bitboard b = ray & blockers) {
        int nearest = dir < South ? std::countr_zero(b) : 63 - std::countl_zero(b);
        ray ^= RAYS[dir][nearest];
    }
    return ray;
}

} // namespace detail

// Reference ray scans: build compile-time tables and validate the runtime lookup tables
constexpr Bitboard ray_rook_attacks(Square sq, Bitboard blockers = bb::EMPTY) noexcept {
    if (!is_valid_square(sq)) return bb::EMPTY;
    size_t s = static_cast<size_t>(sq);
    return detail::ray_attacks(detail::North, s, blockers) | detail::ray_attacks(detail::East, s, blockers) |
           detail::ray_attacks(detail::South, s, blockers) | detail::ray_attacks(detail::West, s, blockers);
}

constexpr Bitboard ray_bishop_attacks(Square sq, Bitboard blockers = bb::EMPTY) noexcept {
    if (!is_valid_square(sq)) return bb::EMPTY;
    size_t s = static_cast<size_t>(sq);
    return detail::ray_attacks(detail::NorthEast, s, blockers) | detail::ray_attacks(detail::NorthWest, s, blockers) |
           detail::ray_attacks(detail::SouthEast, s, blockers) | detail::ray_attacks(detail::SouthWest, s, blockers);
}

namespace detail {

consteval std::array<Bitboard, NUM_SQUARES> init_knight_attacks() {
    std::array<Bitboard, NUM_SQUARES> table{};
    for (int r = 0; r < 8; ++r) {
        for (int f = 0; f < 8; ++f) {
            Square sq = make_square(static_cast<File>(f), static_cast<Rank>(r));
            Bitboard b = 0ULL;
            const int dr[] = {2, 1, -1, -2, -2, -1, 1, 2};
            const int df[] = {1, 2, 2, 1, -1, -2, -2, -1};

            for (int i = 0; i < 8; ++i) {
                int nr = r + dr[i];
                int nf = f + df[i];
                if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
                    Square target = make_square(static_cast<File>(nf), static_cast<Rank>(nr));
                    b |= (1ULL << static_cast<uint8_t>(target));
                }
            }
            table[static_cast<size_t>(sq)] = b;
        }
    }
    return table;
}

consteval std::array<Bitboard, NUM_SQUARES> init_king_attacks() {
    std::array<Bitboard, NUM_SQUARES> table{};
    for (int r = 0; r < 8; ++r) {
        for (int f = 0; f < 8; ++f) {
            Square sq = make_square(static_cast<File>(f), static_cast<Rank>(r));
            Bitboard b = 0ULL;
            const int dr[] = {1, 1, 0, -1, -1, -1, 0, 1};
            const int df[] = {0, 1, 1, 1, 0, -1, -1, -1};

            for (int i = 0; i < 8; ++i) {
                int nr = r + dr[i];
                int nf = f + df[i];
                if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
                    Square target = make_square(static_cast<File>(nf), static_cast<Rank>(nr));
                    b |= (1ULL << static_cast<uint8_t>(target));
                }
            }
            table[static_cast<size_t>(sq)] = b;
        }
    }
    return table;
}

consteval std::array<Bitboard, NUM_SQUARES> init_white_pawn_attacks() {
    std::array<Bitboard, NUM_SQUARES> table{};
    for (int r = 0; r < 8; ++r) {
        for (int f = 0; f < 8; ++f) {
            Square sq = make_square(static_cast<File>(f), static_cast<Rank>(r));
            Bitboard b = 0ULL;
            if (r < 7) {
                if (f > 0) {
                    Square target = make_square(static_cast<File>(f - 1), static_cast<Rank>(r + 1));
                    b |= (1ULL << static_cast<uint8_t>(target));
                }
                if (f < 7) {
                    Square target = make_square(static_cast<File>(f + 1), static_cast<Rank>(r + 1));
                    b |= (1ULL << static_cast<uint8_t>(target));
                }
            }
            table[static_cast<size_t>(sq)] = b;
        }
    }
    return table;
}

consteval std::array<Bitboard, NUM_SQUARES> init_black_pawn_attacks() {
    std::array<Bitboard, NUM_SQUARES> table{};
    for (int r = 0; r < 8; ++r) {
        for (int f = 0; f < 8; ++f) {
            Square sq = make_square(static_cast<File>(f), static_cast<Rank>(r));
            Bitboard b = 0ULL;
            if (r > 0) {
                if (f > 0) {
                    Square target = make_square(static_cast<File>(f - 1), static_cast<Rank>(r - 1));
                    b |= (1ULL << static_cast<uint8_t>(target));
                }
                if (f < 7) {
                    Square target = make_square(static_cast<File>(f + 1), static_cast<Rank>(r - 1));
                    b |= (1ULL << static_cast<uint8_t>(target));
                }
            }
            table[static_cast<size_t>(sq)] = b;
        }
    }
    return table;
}

consteval std::array<std::array<Bitboard, NUM_SQUARES>, 2> init_pawn_attacks() {
    return { init_white_pawn_attacks(), init_black_pawn_attacks() };
}

// PEXT index with BMI2, fancy magic otherwise; tables are filled in attacks.cpp
struct SliderEntry {
    Bitboard mask{0};
    Bitboard magic{0};
    const Bitboard* attacks{nullptr};
    unsigned shift{0};

    [[nodiscard]] size_t index(Bitboard occ) const noexcept {
#if defined(__BMI2__)
        return static_cast<size_t>(_pext_u64(occ, mask));
#else
        return static_cast<size_t>(((occ & mask) * magic) >> shift);
#endif
    }
};

extern SliderEntry ROOK_ENTRIES[NUM_SQUARES];
extern SliderEntry BISHOP_ENTRIES[NUM_SQUARES];

} // namespace detail

inline constexpr auto KNIGHT_ATTACKS = detail::init_knight_attacks();
inline constexpr auto KING_ATTACKS = detail::init_king_attacks();
inline constexpr auto PAWN_ATTACKS = detail::init_pawn_attacks();

constexpr Bitboard knight_attacks(Square sq) noexcept {
    if (!is_valid_square(sq)) return bb::EMPTY;
    return KNIGHT_ATTACKS[static_cast<size_t>(sq)];
}

constexpr Bitboard king_attacks(Square sq) noexcept {
    if (!is_valid_square(sq)) return bb::EMPTY;
    return KING_ATTACKS[static_cast<size_t>(sq)];
}

constexpr Bitboard pawn_attacks(Color color, Square sq) noexcept {
    if (!is_valid_square(sq)) return bb::EMPTY;
    return PAWN_ATTACKS[static_cast<size_t>(color)][static_cast<size_t>(sq)];
}

inline Bitboard rook_attacks(Square sq, Bitboard blockers = bb::EMPTY) noexcept {
    if (!is_valid_square(sq)) return bb::EMPTY;
    const detail::SliderEntry& e = detail::ROOK_ENTRIES[static_cast<size_t>(sq)];
    return e.attacks[e.index(blockers)];
}

inline Bitboard bishop_attacks(Square sq, Bitboard blockers = bb::EMPTY) noexcept {
    if (!is_valid_square(sq)) return bb::EMPTY;
    const detail::SliderEntry& e = detail::BISHOP_ENTRIES[static_cast<size_t>(sq)];
    return e.attacks[e.index(blockers)];
}

inline Bitboard queen_attacks(Square sq, Bitboard blockers = bb::EMPTY) noexcept {
    return bishop_attacks(sq, blockers) | rook_attacks(sq, blockers);
}

constexpr Bitboard pawn_ep_attackers(Color side_to_move, Square ep_sq, Bitboard friendly_pawns) noexcept {
    if (!is_valid_square(ep_sq)) return bb::EMPTY;
    return pawn_attacks(~side_to_move, ep_sq) & friendly_pawns;
}

constexpr Square pawn_ep_captured_square(Square ep_sq, Color side_to_move) noexcept {
    if (!is_valid_square(ep_sq)) return Square::None;
    return side_to_move == Color::White
        ? static_cast<Square>(static_cast<uint8_t>(ep_sq) - 8)
        : static_cast<Square>(static_cast<uint8_t>(ep_sq) + 8);
}

constexpr Square ep_target_square(Square double_push_from, Color side_moved) noexcept {
    if (!is_valid_square(double_push_from)) return Square::None;
    return side_moved == Color::White
        ? static_cast<Square>(static_cast<uint8_t>(double_push_from) + 8)
        : static_cast<Square>(static_cast<uint8_t>(double_push_from) - 8);
}

} // namespace attacks
} // namespace chess
