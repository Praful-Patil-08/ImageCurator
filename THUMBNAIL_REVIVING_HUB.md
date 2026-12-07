# Thumbnail Reviving Hub

## What we want to build

A private workspace where multiple reviewers can judge thumbnails at the same time, share batches of decisions, and learn what works for a specific channel. The longer-term goal is to use authorized, reviewed examples to rank and generate thumbnails that fit a channel’s audience, style, and video brief.

## Functionality to add

- **Shared review queues.** Invite reviewers and build queues by creator, domain, time period, and video format. Assign separate batches for coverage and overlapping batches when comparing judgments.
- **Fast review controls.** Keep **Bad**, **Average**, and **Good**. Add **Not sure**, one-tap reasons, optional notes, and a feed-size preview. Show a short channel brief and capture channel fit and personal preference as separate fields.
- **Side-by-side comparison.** Show two candidates for the same video brief and let reviewers choose **A**, **B**, or **Tie**. Save the pair, preference, and optional reason.
- **Live dashboard.** Show who is online or idle, their current channel and queue, and how many thumbnails they’ve rated and committed. Add filters for missing reasons, skipped items, and disagreements.
- **Review commits.** Let a reviewer inspect their draft batch and add a message before committing it. Keep the exact revisions in each commit. Provide side-by-side review, comments, and an explicit team decision for disagreements.
- **AI assistance.** Offer Laya hints based on the reviewer’s own earlier ratings. Keep calibration queues blind and record when a hint was shown. Optionally use Gemini after reviews are revealed to summarize the reasons reviewers wrote and suggest a discussion question.
- **Dataset releases.** Track asset versions and training permissions. Export authorized examples with their briefs, review revisions, reason tags, and comparison labels.

## How it works

Each reviewer signs in on their own device and connects to the same Supabase workspace. The existing FrameDNA queue loads thumbnails in small batches. Ratings save as private drafts, and pending saves retry when the connection returns. The dashboard shows presence and progress counts as reviewers work.

A commit publishes a batch of exact review revisions to the workspace. For an overlapping assignment, the hub reveals ratings and reasons once both reviewers have committed that item. A correction creates a new revision, and a team decision sits alongside the original judgments.

For model development, assemble authorized versions of thumbnails with their video briefs and review evidence. Keep related designs together when splitting training and evaluation data. Start by testing whether a ranker can pick the preferred thumbnail for an unseen brief. Use it to rank candidates from a generator conditioned on the channel brief.

## Workflow

```mermaid
flowchart TD
    A["Sign in to a shared workspace"] --> B["Select a creator and create a review queue"]
    B --> C["Assign batches to reviewers"]
    C --> D["Review independently with ratings, reasons, or A/B choices"]
    D --> E["Save drafts and sync pending reviews"]
    C --> F["Share online status and active channel"]
    E --> G["Update dashboard progress"]
    F --> G
    E --> H["Inspect the batch and commit reviews"]
    H --> I["Reveal overlapping reviews after both commit"]
    I --> J["Compare ratings, discuss differences, and record a team decision"]
    J --> K{"Asset authorized for training?"}
    K -->|Yes| L["Create a versioned dataset with briefs and review evidence"]
    K -->|Review reference only| M["Keep available in the review library"]
    L --> N["Evaluate a ranker on held-out briefs"]
    N --> O["Generate and rank channel-specific candidates"]
    O --> D
```
