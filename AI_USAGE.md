# How AI was used to build Longhand

Longhand was built by one person working with an AI coding agent. This file describes the workflow, what the AI produced, and what the human did.

## Workflow

1. **Reading the contest.** The agent read the rules, prizes, builder FAQ, kits and starter pages, and listed the 140 projects already entered, so the idea could avoid what was taken (readiness checkers, spending-limit agents, vaults, escrows, notaries and more).
2. **Choosing the idea, blind.** Two different AI models each proposed ideas from the same brief (rules, limits and the list of taken ideas, but none of our own ideas). A third model, in a fresh context, judged both lists without knowing which model wrote which, struck any idea that clashed with an existing entry, and ranked the rest. The human picked Longhand from that shortlist.
3. **Spikes before code.** The agent checked the risky parts on the live testnet first: `pqcVerify` through `eth_call` with a locally made ML-DSA-87 signature, the QoreX message format, and the EVM window. Only then did it write the contract.
4. **Build and test loop.** The agent wrote the contract and its Hardhat tests (real ML-DSA-87 signatures from the SDK, a mock precompile that accepts only signatures the real library verified), deployed to `qorechain-diana`, and ran live checks after every change: a genuine autograph accepted, a forged and an altered one refused, presses through both lanes.
5. **Letting the chain correct the design.** Three findings came from testing on chain, not from documentation, and each changed the design:
   - QoreX refuses to sign `MsgCrossVMCall`, so pressing moved to the postage plus press-office design.
   - Logs from a native cross-VM call are not served by the EVM RPC, so v2 stores every signature on chain.
   - The cross-VM message validates `source_vm` against the target.
6. **Real wallet, real person.** The first autograph signed in QoreX (No. 3) was signed and paid for by the human in his own wallet, while the agent watched the page and the chain.
7. **Video and docs.** The agent wrote the README and drew the video frame by frame in code (motion graphics from real chain data and real app screenshots, synthesised sound), after a short style test the human reviewed.

## What the AI produced

- All code: `contracts/` (contract, tests, scripts), `web/` (the app and its cursive renderer), `relay/` (the press office).
- The README, this file and the project page text.
- The video (code-drawn animation, no generated footage, no generated voice).

## What the human did

- Chose Longhand from the blind shortlist, and set the scope: two entries, only mandatory publishing, no popularity work.
- Created and controls every account: GitHub, X, the QoreX wallet (the recovery phrase never left him), the QoreChain dashboard login for the faucet, Cloudflare and YouTube.
- Approved every wallet action himself: connecting, signing the first autograph, paying postage.
- Approved everything public before it happened: the repository, the deployment, the project page and the video.
- Reviewed the video style test.

## Guardrails

- Nothing was claimed without a test on chain. Every address and transaction in the README can be checked on `qorechain-diana`.
- Keys stay out of the repository (testnet-only keys in git-ignored files and in the Worker's encrypted secret).
- Every byte drawn in the app and in the video is a real signature from the chain, not sample data.
