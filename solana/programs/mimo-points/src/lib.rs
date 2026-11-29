//! Mimo points on Solana.
//!
//! - A valid review (or a story about a product) mints points to the user's wallet.
//!   The server attests that the review is valid, so only the config authority can mint.
//!   A review is recorded by the hash of its content and the product it is about.
//!   The same review hash can never mint twice.
//! - The shop burns points. The user signs the burn; the sponsor pays the fee and the rent,
//!   so the user needs no SOL. The price comes from the item account on chain, not from the caller.
//! - The points mint is a Token-2022 mint with the NonTransferable extension:
//!   points are earned and spent in Mimo, and cannot be sent to another wallet.
//!
//! Points never depend on what a review says (stars or words). The server decides only
//! whether the review is real and about a real product.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::program_option::COption;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{self, Burn, Mint, MintTo, TokenAccount, TokenInterface};

use crate::program::MimoPoints;

declare_id!("HQ6GREfc4MPH59sSMPV5yxn8aqYEmk1gr1DyDmbwBd3i");

pub const CONFIG_SEED: &[u8] = b"config";
pub const MEMBER_SEED: &[u8] = b"member";
pub const REVIEW_SEED: &[u8] = b"review";
pub const ITEM_SEED: &[u8] = b"item";
pub const OWNED_SEED: &[u8] = b"owned";

/// One review or story can never mint more than this, whatever the server asks for.
pub const MAX_AWARD: u64 = 100;
/// Item ids are PDA seeds, so they are 32 bytes or less.
pub const MAX_ITEM_ID: usize = 32;
pub const MAX_PRODUCT_ID: usize = 64;

pub const KIND_REVIEW: u8 = 0;
pub const KIND_STORY: u8 = 1;

#[program]
pub mod mimo_points {
    use super::*;

    /// Sets up the program once. Only the program's upgrade authority can call it.
    /// The mint must already exist, with 0 decimals and this config as its mint authority.
    pub fn initialize(ctx: Context<Initialize>, authority: Pubkey) -> Result<()> {
        let mint = &ctx.accounts.mint;
        require!(mint.decimals == 0, MimoError::BadMint);
        require!(mint.mint_authority == COption::Some(ctx.accounts.config.key()), MimoError::BadMint);
        require!(mint.freeze_authority.is_none(), MimoError::BadMint);

        let config = &mut ctx.accounts.config;
        config.authority = authority;
        config.mint = mint.key();
        config.reviews = 0;
        config.minted = 0;
        config.burned = 0;
        config.bump = ctx.bumps.config;
        Ok(())
    }

    /// Gives the minting and catalog rights to a new key (for example a new sponsor key).
    pub fn set_authority(ctx: Context<SetAuthority>, new_authority: Pubkey) -> Result<()> {
        ctx.accounts.config.authority = new_authority;
        Ok(())
    }

    /// Adds a shop item, or changes its price or state. Cosmetics are bought once; treats can be bought again.
    pub fn set_item(ctx: Context<SetItem>, item_id: String, price: u64, consumable: bool, active: bool) -> Result<()> {
        check_item_id(&item_id)?;
        require!(price > 0, MimoError::BadAmount);
        let item = &mut ctx.accounts.item;
        item.id = item_id;
        item.price = price;
        item.consumable = consumable;
        item.active = active;
        item.bump = ctx.bumps.item;
        Ok(())
    }

    /// Records a valid review or story and mints its points to the user's wallet.
    /// review_hash: sha256 of the review content. product_id: the product the review is about.
    pub fn record_review(ctx: Context<RecordReview>, review_hash: [u8; 32], product_id: String, kind: u8, amount: u64) -> Result<()> {
        require!(!product_id.is_empty() && product_id.len() <= MAX_PRODUCT_ID, MimoError::BadId);
        require!(kind == KIND_REVIEW || kind == KIND_STORY, MimoError::BadKind);
        require!(amount > 0 && amount <= MAX_AWARD, MimoError::BadAmount);
        let now = Clock::get()?.unix_timestamp;
        let user = ctx.accounts.user.key();

        let review = &mut ctx.accounts.review;
        review.hash = review_hash;
        review.product_id = product_id.clone();
        review.kind = kind;
        review.amount = amount;
        review.at = now;
        review.bump = ctx.bumps.review;

        let member = &mut ctx.accounts.member;
        if member.user == Pubkey::default() {
            member.user = user;
            member.bump = ctx.bumps.member;
        }
        if kind == KIND_REVIEW {
            member.reviews = member.reviews.checked_add(1).ok_or(MimoError::Overflow)?;
        } else {
            member.stories = member.stories.checked_add(1).ok_or(MimoError::Overflow)?;
        }
        member.earned = member.earned.checked_add(amount).ok_or(MimoError::Overflow)?;
        member.last_at = now;

        let bump = {
            let config = &mut ctx.accounts.config;
            config.reviews = config.reviews.checked_add(1).ok_or(MimoError::Overflow)?;
            config.minted = config.minted.checked_add(amount).ok_or(MimoError::Overflow)?;
            config.bump
        };
        let bump_seed = [bump];
        let signer: &[&[u8]] = &[CONFIG_SEED, &bump_seed];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.user_points.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[signer],
            ),
            amount,
        )?;

        emit!(ReviewRecorded { user, product_id, review_hash, kind, amount });
        Ok(())
    }

    /// Buys a cosmetic (fur, accessory). It burns the item's price, and the user owns the item from then on.
    pub fn buy_item(ctx: Context<BuyItem>, item_id: String) -> Result<()> {
        let item = &ctx.accounts.item;
        require!(item.active, MimoError::ItemOff);
        require!(!item.consumable, MimoError::WrongKind);
        let price = item.price;
        burn_points(&ctx.accounts.token_program, &ctx.accounts.mint, &ctx.accounts.user_points, &ctx.accounts.user, price)?;

        let now = Clock::get()?.unix_timestamp;
        let owned = &mut ctx.accounts.owned;
        owned.user = ctx.accounts.user.key();
        owned.item_id = item_id.clone();
        owned.at = now;
        owned.bump = ctx.bumps.owned;
        spend(&mut ctx.accounts.member, &mut ctx.accounts.config, price, false)?;

        emit!(ItemBought { user: ctx.accounts.user.key(), item_id, price, consumable: false });
        Ok(())
    }

    /// Buys a treat (snack, boba). It burns the price each time; nothing is kept but the count.
    pub fn buy_treat(ctx: Context<BuyTreat>, item_id: String) -> Result<()> {
        let item = &ctx.accounts.item;
        require!(item.active, MimoError::ItemOff);
        require!(item.consumable, MimoError::WrongKind);
        let price = item.price;
        burn_points(&ctx.accounts.token_program, &ctx.accounts.mint, &ctx.accounts.user_points, &ctx.accounts.user, price)?;
        spend(&mut ctx.accounts.member, &mut ctx.accounts.config, price, true)?;

        emit!(ItemBought { user: ctx.accounts.user.key(), item_id, price, consumable: true });
        Ok(())
    }
}

fn check_item_id(id: &str) -> Result<()> {
    require!(!id.is_empty() && id.len() <= MAX_ITEM_ID, MimoError::BadId);
    require!(id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'), MimoError::BadId);
    Ok(())
}

fn burn_points<'info>(
    token_program: &Interface<'info, TokenInterface>,
    mint: &InterfaceAccount<'info, Mint>,
    from: &InterfaceAccount<'info, TokenAccount>,
    owner: &Signer<'info>,
    price: u64,
) -> Result<()> {
    require!(from.amount >= price, MimoError::NotEnoughPoints);
    token_interface::burn(
        CpiContext::new(
            token_program.to_account_info(),
            Burn { mint: mint.to_account_info(), from: from.to_account_info(), authority: owner.to_account_info() },
        ),
        price,
    )
}

fn spend(member: &mut Account<Member>, config: &mut Account<Config>, price: u64, treat: bool) -> Result<()> {
    member.spent = member.spent.checked_add(price).ok_or(MimoError::Overflow)?;
    if treat {
        member.treats = member.treats.checked_add(1).ok_or(MimoError::Overflow)?;
    }
    config.burned = config.burned.checked_add(price).ok_or(MimoError::Overflow)?;
    Ok(())
}

// --- Accounts ----------------------------------------------------------------

#[account]
#[derive(InitSpace)]
pub struct Config {
    /// The key that attests reviews and edits the catalog. Today it is the sponsor key on the server.
    pub authority: Pubkey,
    pub mint: Pubkey,
    pub reviews: u64,
    pub minted: u64,
    pub burned: u64,
    pub bump: u8,
}

/// One per wallet. It counts what the user shared and spent.
#[account]
#[derive(InitSpace)]
pub struct Member {
    pub user: Pubkey,
    pub reviews: u32,
    pub stories: u32,
    pub treats: u32,
    pub earned: u64,
    pub spent: u64,
    pub last_at: i64,
    pub bump: u8,
}

/// One per review. The text stays off chain; its hash pins it, so it cannot be edited later.
#[account]
#[derive(InitSpace)]
pub struct Review {
    pub hash: [u8; 32],
    #[max_len(64)]
    pub product_id: String,
    pub kind: u8,
    pub amount: u64,
    pub at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Item {
    #[max_len(32)]
    pub id: String,
    pub price: u64,
    pub consumable: bool,
    pub active: bool,
    pub bump: u8,
}

/// Proof that a wallet owns a cosmetic. It exists once per wallet and item.
#[account]
#[derive(InitSpace)]
pub struct Owned {
    pub user: Pubkey,
    #[max_len(32)]
    pub item_id: String,
    pub at: i64,
    pub bump: u8,
}

// --- Instruction accounts ----------------------------------------------------

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(mint::token_program = token_program)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ MimoError::NotAdmin)]
    pub program: Program<'info, MimoPoints>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ MimoError::NotAdmin)]
    pub program_data: Account<'info, ProgramData>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetAuthority<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ MimoError::NotAuthority)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
#[instruction(item_id: String)]
pub struct SetItem<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ MimoError::NotAuthority)]
    pub config: Account<'info, Config>,
    #[account(init_if_needed, payer = authority, space = 8 + Item::INIT_SPACE, seeds = [ITEM_SEED, item_id.as_bytes()], bump)]
    pub item: Account<'info, Item>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(review_hash: [u8; 32])]
pub struct RecordReview<'info> {
    /// The sponsor: it attests the review and pays the fee and the rent.
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ MimoError::NotAuthority, has_one = mint)]
    pub config: Account<'info, Config>,
    #[account(mut, mint::token_program = token_program)]
    pub mint: InterfaceAccount<'info, Mint>,
    /// CHECK: The wallet that earns the points. It does not sign, so the user needs no SOL.
    pub user: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = authority, space = 8 + Member::INIT_SPACE, seeds = [MEMBER_SEED, user.key().as_ref()], bump)]
    pub member: Account<'info, Member>,
    #[account(init, payer = authority, space = 8 + Review::INIT_SPACE, seeds = [REVIEW_SEED, review_hash.as_ref()], bump)]
    pub review: Account<'info, Review>,
    #[account(
        init_if_needed,
        payer = authority,
        associated_token::mint = mint,
        associated_token::authority = user,
        associated_token::token_program = token_program,
    )]
    pub user_points: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(item_id: String)]
pub struct BuyItem<'info> {
    /// The sponsor pays the fee and the rent of the ownership record.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub user: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = mint)]
    pub config: Account<'info, Config>,
    #[account(mut, mint::token_program = token_program)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(seeds = [ITEM_SEED, item_id.as_bytes()], bump = item.bump)]
    pub item: Account<'info, Item>,
    #[account(init, payer = payer, space = 8 + Owned::INIT_SPACE, seeds = [OWNED_SEED, user.key().as_ref(), item_id.as_bytes()], bump)]
    pub owned: Account<'info, Owned>,
    #[account(mut, seeds = [MEMBER_SEED, user.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = user, associated_token::token_program = token_program)]
    pub user_points: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(item_id: String)]
pub struct BuyTreat<'info> {
    pub user: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = mint)]
    pub config: Account<'info, Config>,
    #[account(mut, mint::token_program = token_program)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(seeds = [ITEM_SEED, item_id.as_bytes()], bump = item.bump)]
    pub item: Account<'info, Item>,
    #[account(mut, seeds = [MEMBER_SEED, user.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = user, associated_token::token_program = token_program)]
    pub user_points: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

// --- Events and errors -------------------------------------------------------

#[event]
pub struct ReviewRecorded {
    pub user: Pubkey,
    pub product_id: String,
    pub review_hash: [u8; 32],
    pub kind: u8,
    pub amount: u64,
}

#[event]
pub struct ItemBought {
    pub user: Pubkey,
    pub item_id: String,
    pub price: u64,
    pub consumable: bool,
}

#[error_code]
pub enum MimoError {
    #[msg("The mint must have 0 decimals, no freeze authority, and the config as mint authority")]
    BadMint,
    #[msg("Only the program's upgrade authority can initialize")]
    NotAdmin,
    #[msg("Only the config authority can do this")]
    NotAuthority,
    #[msg("The id is empty, too long, or has characters other than a-z, 0-9 and -")]
    BadId,
    #[msg("The kind must be 0 (review) or 1 (story)")]
    BadKind,
    #[msg("The amount must be more than 0 and not more than the limit")]
    BadAmount,
    #[msg("This item is not for sale now")]
    ItemOff,
    #[msg("Use buy_item for cosmetics and buy_treat for treats")]
    WrongKind,
    #[msg("Not enough points")]
    NotEnoughPoints,
    #[msg("A counter overflowed")]
    Overflow,
}
