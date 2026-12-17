-- AlterTable
ALTER TABLE "schedule" ADD COLUMN     "roomName" TEXT,
ALTER COLUMN "link" DROP NOT NULL,
ALTER COLUMN "platform" SET DEFAULT 'jitsi';

-- CreateIndex
CREATE UNIQUE INDEX "schedule_roomName_key" ON "schedule"("roomName");
