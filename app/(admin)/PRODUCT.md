# Product

<!-- impeccable:product-schema 1 -->

Scope: GYMS, the signed-in workspace at `/admin` and its sign-in pages at `/auth`. The public site at `/{en,ko}` has a different audience and is not covered here. Visual decisions live in [DESIGN.md](DESIGN.md).

Facts marked "owner, 2026-12-30" were confirmed by the site owner on that date. Everything else was read from the repository.

## Platform

web

## Users

**Primary: the chapter's operators (`LEAD` and `CORE`), working on a laptop** (owner, 2026-12-30). They create and correct sessions, projects, members and parts. When operator and member needs conflict on a screen, operators come first.

**Secondary: ordinary members (`MEMBER`, `ALUMNUS`), also mainly on a laptop** (owner, 2026-12-30). They check and register for sessions, read projects and edit their own profile. A `MEMBER` can also add projects; an `ALUMNUS` cannot.

| Role          | What they do in GYMS                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `SUPER_ADMIN` | Everything a `LEAD` does, plus managing other leads. Must pass a second factor at sign-in and again before each dangerous action |
| `LEAD`        | All data in every generation. Approves new accounts, changes roles, manages generations, writes announcements                    |
| `CORE`        | Runs members, parts, sessions and projects, only in the generations they belong to. Cannot approve accounts                      |
| `MEMBER`      | Reads sessions and projects, registers for sessions, adds projects, edits their own projects and profile                         |
| `ALUMNUS`     | Reads sessions and projects, registers for sessions, edits their own profile                                                     |
| `UNVERIFIED`  | A new account waiting for approval. Sees only the "no access" page                                                               |

The rules are in `lib/server/permission/policy.ts` and `docs/architecture/auth-and-permissions.md`.

## Product Purpose

GYMS is the management system of GDGoC Yonsei, a student developer chapter at Yonsei University. What operators and members enter here becomes the chapter's public record of sessions, projects and people.

It is working when (owner, 2026-12-30):

1. **The record is complete.** Every session and project is entered in Korean and English, reaches the public site and outlives the generation that made it.
2. **Operating takes less time.** Repeated work such as registering a session, approving an account or filling a part takes few steps.
3. **Members use it on their own.** They register for sessions, add projects and update profiles without asking an operator.
4. **The next generation can take over.** New operators understand permissions and generation scope without a briefing.

## Positioning

One entry serves three places. A session or project saved in GYMS appears on the public site when it is published, and members can do the same work through an AI client over GYMS MCP, under the same role and rules.

## Operating Context

- **Known pain point:** creating and editing sessions and projects is the most tiresome and error-prone job for operators (owner, 2026-12-30). Which step causes the trouble has not been researched.
  - A session form asks for images, name, location and description in two languages, type, category, publication, who may join, capacity, start and end time, a part and participants.
  - A project form asks for a main image, at least one content image, name, summary and content in two languages, at least one participant, and optional links and tags.
- **Generation scope:** list pages show one generation at a time. Only a `LEAD` can choose all generations. Creating data requires one specific generation. A person approved but not yet placed in a part has no generation and sees empty lists.
- **Joining:** a person signs in with GitHub or Google, a `LEAD` approves the account and gives a role, and the first visit asks for profile details before the dashboard opens.
- **Turnover:** operators change with each generation, so there are always people new to the tool.
- **Other channels in use:** Google Calendar subscription, session notification emails, and MCP clients such as Claude, ChatGPT and Codex.

## Capabilities and Constraints

**Areas:** home, members, sessions, projects, analytics, generations, parts, announcements, profile, MCP connections. Navigation shows only what the role may open.

**Constraints on any design work:**

- Hiding a button is not a permission check. The server decides again on every action.
- Contact details (email, phone, student ID) are visible in GYMS only to the person, a `LEAD`, or members who share a generation.
- Deleting, approving and changing roles requested through an AI client run only after a person confirms them in GYMS.
- Dangerous actions by a `SUPER_ADMIN` ask for a passkey or authenticator code each time.
- Sessions and projects need both languages before they can be saved.
- Images can be up to 200 MB each and upload straight from the browser.
- Session times are Seoul wall-clock times.
- Announcements can be written and deleted, not edited. Each member sees one once, as a dialog.

**Terms**

| Korean    | English       | Meaning                                                             |
| --------- | ------------- | ------------------------------------------------------------------- |
| 기수      | Generation    | A cohort of the chapter. Parts and projects belong to one           |
| 파트      | Part          | A team inside a generation. Membership in a part gives access to it |
| 세션      | Session       | A chapter event people attend. Not a login session                  |
| 프로젝트  | Project       | Something members built                                             |
| 현재 범위 | Current scope | The generation the lists are showing                                |
| 공지      | Announcement  | A message to every GYMS member                                      |
| 승인 대기 | Pending       | An `UNVERIFIED` account waiting for a `LEAD`                        |

**Open decisions**

- Korean and English screens, light and dark themes, and the accessibility rules below exist today. Asked on 2026-12-30 what a redesign must keep, the owner chose only the brand commitments. Do not remove these three without asking.
- Phones are supported but are not the main environment. How complete the phone experience must be is undecided.

## Brand Commitments

Binding for any redesign (owner, 2026-12-30):

- The product is called **GYMS**.
- It keeps the GDG identity: the chapter logo (`public/gdgoc-yonsei-logo.svg`, `public/gdg-logo.svg`) and the GDG colors.

## Evidence on Hand

- Interface copy in both languages: `lib/admin-i18n/messages/ko.ts`, `lib/admin-i18n/messages/en.ts`.
- Generated sample data for local work: `pnpm db:seed`. Never use real member data in mockups or screenshots.
- Browser tests of the admin flows: `tests/e2e/admin-*.spec.ts`, `tests/e2e/admin-crud/`.
- Not available: user interviews, usability tests, support requests, and usage figures for GYMS itself. The analytics pages measure the public site.

## Product Principles

1. **Operator speed first.** Favor the person entering data on a laptop over the occasional reader.
2. **Make the complete record the easy path.** Show what is still missing, in which language, before saving.
3. **Always show where you are working.** Generation scope and role limits explain themselves when a list is empty or an action is missing.
4. **Let members finish alone.** A member's task should never need an operator to explain it.
5. **Be careful where it cannot be undone.** Name the exact target before deleting, approving or changing a role.

## Accessibility & Inclusion

Current requirements, recorded in [DESIGN.md](DESIGN.md) and the [project design direction](../../DESIGN.md): text contrast of 4.5:1 or more, 44px hit areas, full keyboard use with visible focus, status announcements for loading and errors, and reduced motion. No formal standard such as a WCAG level has been set, and no specific user needs are recorded. Member records include a foreigner flag (`isForeigner`), so some members may rely on the English screens; how many is not recorded.
