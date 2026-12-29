-- 인덱스를 먼저 지우면 트랜잭션이 끝날 때까지 표가 잠겨, 번호를 고치는 사이에 새 중복이 들어오지 않는다.
DROP INDEX "analytics_page_views_sessionId_sequence_idx";--> statement-breakpoint
-- 같은 세션에서 순번이 겹친 조회(탭 두 개를 함께 쓴 방문 등)는 지우지 않고 그 세션의 마지막 순번 뒤로 옮긴다.
-- 예전에는 세션당 조회 수에 상한이 없었다. 조회가 수만 개라 smallint를 넘으면 -1부터 거꾸로 매긴다.
WITH ranked AS (
	SELECT
		"id", "sessionId", "occurredAt",
		row_number() OVER (PARTITION BY "sessionId", "sequence" ORDER BY "occurredAt", "id") AS copy,
		max("sequence") OVER (PARTITION BY "sessionId") AS last_sequence
	FROM "analytics_page_views"
), renumbered AS (
	SELECT "id", last_sequence + row_number() OVER (PARTITION BY "sessionId" ORDER BY "occurredAt", "id") AS next_sequence
	FROM ranked WHERE copy > 1
)
UPDATE "analytics_page_views"
SET "sequence" = CASE WHEN next_sequence <= 32767 THEN next_sequence ELSE 32767 - next_sequence END
FROM renumbered WHERE "analytics_page_views"."id" = renumbered."id";--> statement-breakpoint
CREATE UNIQUE INDEX "analytics_page_views_sessionId_sequence_key" ON "analytics_page_views" USING btree ("sessionId","sequence");--> statement-breakpoint
-- 예전 수집 코드가 남긴 메일 주소와 전화번호를 지운다. 지금 코드처럼 어떤 종류의 연락처였는지만 남긴다.
UPDATE "analytics_events" SET "targetUrl" = lower(split_part("targetUrl", ':', 1)) || ':'
WHERE "targetUrl" ~* '^(mailto|tel):.';
