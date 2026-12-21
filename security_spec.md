# Firestore Security Specification (PitchSide Lab)

## 1. Data Invariants

1. **Owner-Isolated Profiles (`/users/{userId}`)**: Only an email-verified authenticated user whose `request.auth.uid == userId` may read, create, or update their own profile. Listing `/users` is strictly denied to prevent PII enumeration.
2. **Parent-Scoped Sessions (`/users/{userId}/sessions/{sessionId}`)**: Every `AnalysisSession` must belong to an existing `/users/{userId}` document, set `ownerId == request.auth.uid`, and lock `ownerId` and `createdAt` against mutation.
3. **Parent-Scoped Coach Messages (`/users/{userId}/sessions/{sessionId}/messages/{messageId}`)**: Every `CoachMessage` must verify the parent session exists and is owned by `request.auth.uid`, enforce `ownerId == request.auth.uid` and `sessionId` path match, and remain immutable after creation.
4. **PII-Free Public Coach Profiles (`/coaches/{coachId}`)**: Coach profiles never contain email, phone, or private PII. Only an email-verified owner where `coachId == request.auth.uid == ownerId` may create or update their coach listing. Public `get` and `list` are strictly limited to `resource.data.acceptingPlayers == true` or the verified owner.
5. **Two-Party Scoped Coaching Requests (`/coachingRequests/{requestId}`)**:
   - Readable (`get`, `list`) strictly by the participating `playerId` or `coachId` (`request.auth.uid`).
   - Creatable only by the verified `playerId == request.auth.uid`, with initial `status == 'pending'`, verified coach existence (`exists(/databases/$(database)/documents/coaches/$(incoming().coachId))`), and no pre-populated coach feedback fields.
   - Updatable via strict action branches:
     - **Coach Action**: `request.auth.uid == existing().coachId` while `existing().status in ['pending', 'in_review']`, modifying only `status`, `coachFeedback`, `coachCue`, `recommendedDrillTitle`, `recommendedDrillSteps`, `respondedAt`, `updatedAt`.
     - **Player Cancel Action**: `request.auth.uid == existing().playerId` while `existing().status == 'pending'`, allowing transition solely to `status: 'declined'`.
   - **Terminal State Locking**: Once `status` reaches `'completed'` or `'declined'`, no further updates are permitted.
6. **Server Temporal Integrity**: All `createdAt` and `updatedAt` fields must equal `request.time`.
7. **Bounded Payloads**: All strings, numbers, and arrays enforce explicit `.size()` and numeric bounds.

## 2. Adversarial Payloads (Expected: `PERMISSION_DENIED`)

1. Unauthenticated read/write to `/users/{uid}` or `/coachingRequests/{id}`.
2. Cross-user `get` or `list` on `/users/{otherUid}/sessions` or `/coachingRequests` where `uid` is neither `playerId` nor `coachId`.
3. Spoofed `ownerId` or `coachId != request.auth.uid` on `CoachProfile` creation.
4. Injecting PII (`email`) or shadow fields (`isVerified: true`) into `/coaches/{coachId}`.
5. Creating a `CoachingRequest` with `status: 'completed'` or spoofed `playerId != request.auth.uid`.
6. Creating an orphaned `CoachingRequest` referencing a nonexistent `coachId`.
7. Player attempting to mutate `coachFeedback` or `priceUsd` on `/coachingRequests/{id}`.
8. Coach attempting to mutate `playerGoal`, `priceUsd`, or `platformFeePct` on `/coachingRequests/{id}`.
9. Mutating a `CoachingRequest` after `status` has reached terminal state `'completed'` or `'declined'`.
10. Client-forged `createdAt` or `updatedAt` timestamp (`!= request.time`).
11. Oversized `keyframeDataUrl` (`> 150000` chars) or unbounded `specialties` (`> 6`) / `recommendedDrillSteps` (`> 5`).
12. Creating an orphaned `CoachMessage` when parent `sessionId` does not exist.
