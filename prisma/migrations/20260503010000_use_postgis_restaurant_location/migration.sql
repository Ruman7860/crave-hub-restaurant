CREATE EXTENSION IF NOT EXISTS postgis;

ALTER TABLE "Restaurant" ADD COLUMN "location" geometry(Point,4326);
ALTER TABLE "Restaurant" ADD COLUMN "formattedAddress" TEXT;

UPDATE "Restaurant"
SET
  "location" = ST_SetSRID(
    ST_MakePoint(
      ("autoLocation"->>'longitude')::double precision,
      ("autoLocation"->>'latitude')::double precision
    ),
    4326
  ),
  "formattedAddress" = "autoLocation"->>'formattedAddress'
WHERE
  "autoLocation" ? 'longitude'
  AND "autoLocation" ? 'latitude';

ALTER TABLE "Restaurant" ALTER COLUMN "location" SET NOT NULL;
ALTER TABLE "Restaurant" DROP COLUMN "autoLocation";

CREATE INDEX "Restaurant_location_idx" ON "Restaurant" USING GIST ("location");
