//! Pure text work on meeting transcripts (no I/O): normalization, echo removal, and
//! later the checks on extracted suggestions.

mod echo;
mod normalize;

pub use echo::drop_echo;
pub use normalize::normalize;
