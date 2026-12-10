# คู่มือสถาปัตยกรรมและข้อกำหนดทางเทคนิค: AI Vertical Drama Prompt Studio

เอกสารฉบับนี้รวบรวมโครงสร้างระบบ ขั้นตอนการทำงาน (Workflow) ฐานข้อมูล SQLite ระบบล็อกอิน ChatGPT OAuth 2.0 + PKCE และโครงสร้าง API สำหรับพัฒนาซอฟต์แวร์ **Local Prompt & Storyboard Studio** เพื่อช่วยเร่งกระบวนการผลิตละครสั้นแนวตั้ง (9:16) สไตล์แอป Melolo ด้วย AI (Google Flow / Omni 1.2, Veo และระบบพากย์เสียง AI)

---

## 1. เป้าหมายและภาพรวมระบบ (System Overview)

โปรแกรมนี้ถูกออกแบบมาเพื่อแก้ปัญหาคอขวดในการผลิตละครสั้น AI 50–100 ตอน ได้แก่ **หน้าตัวละครเพี้ยน ชุดเปลี่ยนระหว่างฉาก แสงไม่ต่อเนื่อง และเสียเวลาเขียน Prompt ซ้ำซ้อน** โดยเปลี่ยนจากการสุ่มสร้างทีละภาพ มาเป็นระบบ **Batch & Asset-Locking** ที่จบงานได้ในหน้าจอเดียว

### โครงสร้างเทคโนโลยี (Tech Stack)
* **Application Type:** Local-First Web Application / Desktop App (รันผ่าน `localhost` หรือห่อเป็น Desktop App ด้วย Electron / Browser `--app` mode)
* **Framework:** SvelteKit (Svelte 5 Runes: `$state`, `$derived`, `$effect`) ร่วมกับ `@sveltejs/adapter-node`
* **Styling:** Tailwind CSS (Dark Mode UI ออกแบบมาเพื่อเปิดใช้งานแบบแบ่งครึ่งหน้าจอคู่กับ Google Flow)
* **Database:** SQLite (`better-sqlite3`) เก็บโปรเจกต์ คลังตัวละคร ฉาก และตารางช็อตในเครื่องแบบออฟไลน์ (`./data/studio.db`)
* **AI Engine:** OpenAI Responses API (`POST https://api.openai.com/v1/responses`) เชื่อมต่อผ่านระบบ **Sign in with ChatGPT (OAuth 2.0 + PKCE + Dynamic Client Registration)** เพื่อดึงโควตาจากบัญชี ChatGPT Plus/Pro มาแตกบทเป็นโครงสร้าง JSON (Structured Outputs)
* **File Storage:** โฟลเดอร์ในเครื่อง `./static/uploads/` สำหรับเก็บภาพ Character Sheet 3 มุมและภาพฉากหลังเปล่า

---

## 2. โครงสร้างโฟลเดอร์และไฟล์ในโปรเจกต์ (Directory Structure)

```text
ai-drama-prompt-studio/
├── data/
│   └── studio.db                        # ไฟล์ฐานข้อมูล SQLite (กำหนดใน .gitignore)
├── static/
│   └── uploads/                         # เก็บไฟล์รูปอ้างอิง (ตัวละคร, ชุด, ฉากหลัง)
├── src/
│   ├── lib/
│   │   ├── server/
│   │   │   ├── db.js                    # เชื่อมต่อ better-sqlite3 & สร้างตารางอัตโนมัติ
│   │   │   ├── oauth.js                 # OpenAI OIDC discovery, PKCE helpers, token refresh
│   │   │   ├── openai.js                # เรียก OpenAI Responses API & Structured Outputs
│   │   │   └── prompts.js               # System prompts (แตกช็อต, Contact Sheet, Safe-Rewrite)
│   │   ├── utils/
│   │   │   ├── speechTimer.js           # ตัวคำนวณเวลาพูดจากจำนวนพยางค์ภาษาไทย
│   │   │   └── exporters.js             # ตัวสร้างไฟล์ซับไตเติล .srt และบทพากย์แยกตัวละคร
│   │   └── components/
│   │       ├── Navbar.svelte            # แถบสถานะการเชื่อมต่อ ChatGPT และเมนูโปรเจกต์
│   │       ├── AssetCard.svelte         # การ์ดตัวละคร/ชุด/ฉาก พร้อมระบบลากรูปไปวางในเบราว์เซอร์
│   │       ├── ShotRow.svelte           # แถวตารางช็อต + กล่อง Copy Prompt 3 ส่วน
│   │       └── ContactSheetModal.svelte # หน้าต่างแสดง Prompt แบบรวม 4 ช็อต (2x2 Grid)
│   ├── routes/
│   │   ├── +layout.server.js            # โหลดสถานะ OAuth และข้อมูลโปรเจกต์ปัจจุบัน
│   │   ├── +layout.svelte               # โครงสร้างหน้าเว็บหลัก
│   │   ├── +page.server.js              # โหลดรายการโปรเจกต์และตอนทั้งหมด
│   │   ├── +page.svelte                 # หน้า Dashboard รวมโปรเจกต์
│   │   ├── auth/
│   │   │   ├── login/+server.js         # เริ่มต้นกระบวนการ OAuth PKCE
│   │   │   ├── callback/+server.js      # รับ Code แลก Token และบันทึกลง SQLite
│   │   │   └── logout/+server.js        # ยกเลิก Refresh Token และล้าง Session
│   │   ├── projects/[projectId]/
│   │   │   ├── assets/
│   │   │   │   ├── +page.server.js      # จัดการเพิ่ม/ลบ/แก้ไข ตัวละคร ชุดย่อย และฉากหลัง
│   │   │   │   └── +page.svelte         # หน้าจัดการคลัง Asset Bible
│   │   │   └── episodes/[episodeId]/
│   │   │       ├── +page.server.js      # โหลดบทละคร คลัง Asset และตาราง Shot List
│   │   │       └── +page.svelte         # หน้าจอทำงานหลัก (Split-Screen Production Studio)
│   │   └── api/
│   │       ├── shots/
│   │       │   ├── generate/+server.js  # เรียก Responses API แตกบทเป็นตารางช็อต
│   │       │   ├── rewrite/+server.js   # แก้ไขเฉพาะช็อต หรือใช้โหมด Veo Safe-Rewrite
│   │       │   ├── grid/+server.js      # รวม 4 ช็อตที่เลือกเป็นคำสั่ง 2x2 Contact Sheet
│   │       │   └── [shotId]/+server.js  # อัปเดตสถานะช็อต (is_extend, is_lipsync, status)
│   │       └── upload/+server.js        # รับไฟล์อัปโหลดรูปภาพลง static/uploads
├── package.json
└── svelte.config.js
```

---

## 3. โครงสร้างฐานข้อมูล SQLite (`src/lib/server/db.js`)

ให้สั่งรันคำสั่ง `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;` ทันทีที่เปิดการเชื่อมต่อฐานข้อมูล

```sql
-- 1. ตารางเก็บ Session ของ ChatGPT OAuth (มีได้เพียง 1 แถวสำหรับผู้ใช้บนเครื่อง)
CREATE TABLE IF NOT EXISTS oauth_session (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    client_id TEXT NOT NULL DEFAULT 'dynamic_agent_client',
    host_id TEXT NOT NULL,
    access_token TEXT,
    refresh_token TEXT,
    expires_at INTEGER,                  -- Unix timestamp (วินาที)
    user_email TEXT,
    has_plan_scope INTEGER DEFAULT 0     -- 1 = ได้รับสิทธิ์ 'chatgpt.tokens.use.direct'
);

-- 2. ตารางโปรเจกต์ / เรื่อง
CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    aspect_ratio TEXT NOT NULL DEFAULT '9:16',
    global_style_prompt TEXT NOT NULL DEFAULT 'Vertical 9:16, 35mm cinematic film, moody dramatic lighting, sharp focus',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 3. ตารางคลัง Asset Bible (ตัวละคร, ชุดย่อย, และฉากหลัง)
CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    asset_type TEXT CHECK(asset_type IN ('character', 'outfit', 'location')) NOT NULL,
    parent_asset_id INTEGER,             -- NULL สำหรับตัวละครหลัก/ฉาก; ใส่ id ตัวละครหลักถ้าเป็นชุดย่อย
    tag_name TEXT NOT NULL,              -- เช่น '@Kin', '@Kin:Suit', '@BG_WatchStore'
    visual_desc TEXT NOT NULL,           -- คำบรรยายลักษณะภาพภาษาอังกฤษ
    voice_desc TEXT,                     -- ลักษณะโทนเสียงพากย์ (เฉพาะตัวละคร)
    image_path TEXT,                     -- พาธไฟล์รูปอ้างอิง เช่น '/uploads/kin_suit_sheet.png'
    UNIQUE(project_id, tag_name),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_asset_id) REFERENCES assets(id) ON DELETE CASCADE
);

-- 4. ตารางตอน (Episodes)
CREATE TABLE IF NOT EXISTS episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    episode_number INTEGER NOT NULL,
    title TEXT,
    raw_script TEXT,
    scene_lighting_override TEXT,        -- ค่าแสงเฉพาะตอน (ถ้าต้องการเปลี่ยนจากค่าหลัก)
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

-- 5. ตารางช็อตและชุด Prompt ที่สร้างขึ้น
CREATE TABLE IF NOT EXISTS shots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    shot_order INTEGER NOT NULL,
    shot_size TEXT NOT NULL,             -- เช่น 'Medium Shot', 'Close-up', 'Over-the-Shoulder'
    used_tags TEXT NOT NULL DEFAULT '[]',-- เก็บ JSON array เช่น '["@Kin:Suit", "@BG_WatchStore"]'
    dialogue TEXT,                       -- บทพูดภาษาไทย
    estimated_duration REAL DEFAULT 3.0, -- เวลาพูดโดยประมาณ (วินาที)
    image_prompt TEXT,                   -- Prompt ภาษาอังกฤษสำหรับ Omni 1.2 (ว่างถ้า is_extend = 1)
    video_prompt TEXT NOT NULL,          -- Prompt ภาษาอังกฤษกำกับการเคลื่อนไหวสำหรับ Veo
    audio_prompt TEXT,                   -- แท็กอารมณ์เสียงพากย์และซาวด์เอฟเฟกต์
    is_extend INTEGER DEFAULT 0,         -- 1 = ใช้ฟังก์ชัน Extend ต่อคลิปจากช็อตก่อนหน้า
    is_lipsync INTEGER DEFAULT 0,        -- 1 = ช็อต Close-up ที่ต้องนำไปทำปากขยับ
    status TEXT CHECK(status IN ('pending', 'keyframe_done', 'video_done', 'completed')) DEFAULT 'pending',
    FOREIGN KEY (episode_id) REFERENCES episodes(id) ON DELETE CASCADE
);
```

---

## 4. ข้อกำหนดระบบ ChatGPT OAuth 2.0 + PKCE (`src/lib/server/oauth.js`)

### 4.1 ค่าคงที่และ Endpoints
* **OIDC Discovery URL:** `https://auth.openai.com/.well-known/openid-configuration`
* **Scopes:** `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`
* **Resource Audience:** `https://api.openai.com/v1`
* **Initial Client ID:** `dynamic_agent_client` (เมื่อล็อกอินครั้งแรกสำเร็จ OpenAI จะส่ง `client_id` จริงกลับมาใน Callback ให้บันทึกทับลงในตาราง `oauth_session`)

### 4.2 ขั้นตอนการล็อกอิน (`GET /auth/login`)
1. ดึงค่า `authorization_endpoint` จาก OIDC Discovery URL
2. อ่าน `host_id` และ `client_id` จาก `oauth_session` (หากยังไม่มี `host_id` ให้สร้างด้วย `crypto.randomUUID()`)
3. สร้างค่าสุ่ม `state` (16 bytes), `nonce` (16 bytes) และ `code_verifier` (32 bytes เข้ารหัสแบบ base64url) พร้อมคำนวณ `code_challenge = base64url(sha256(code_verifier))`
4. เก็บ `{ state, nonce, codeVerifier }` ลงใน Cookie แบบ `HttpOnly`, `SameSite=Lax` (`maxAge: 600`)
5. สั่ง Redirect (`302`) ไปยัง `authorization_endpoint` พร้อมแนบ Query Parameters: `response_type=code`, `client_id`, `redirect_uri={origin}/auth/callback`, `scope`, `resource=https://api.openai.com/v1`, `ext_agent_host_id`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`

### 4.3 ขั้นตอนรับ Token (`GET /auth/callback`)
1. ตรวจสอบค่า `state` จาก URL ให้ตรงกับใน Cookie `oauth_pkce`
2. ดึงค่า `code` และ `client_id` (ถ้ามี) จาก Query Parameters
3. ส่งคำขอ `POST` ไปยัง `token_endpoint` (`application/x-www-form-urlencoded`) ด้วย `grant_type=authorization_code`, `client_id`, `code`, `redirect_uri`, และ `code_verifier`
4. ตรวจสอบว่า `tokens.scope` มีคำว่า `chatgpt.tokens.use.direct` หรือไม่ เพื่อตั้งค่า `has_plan_scope = 1`
5. บันทึก `client_id`, `access_token`, `refresh_token`, `expires_at` (`now + expires_in`) และ `has_plan_scope` ลงตาราง `oauth_session`

### 4.4 การต่ออายุ Token อัตโนมัติและการออกจากระบบ
* **Auto-Refresh:** ก่อนเรียก Responses API ทุกครั้ง ให้ตรวจสอบว่า `expires_at - 60 <= now` หรือไม่ หากใกล้หมดอายุให้ส่ง `POST` ไปที่ `token_endpoint` ด้วย `grant_type=refresh_token`, `client_id` และ `refresh_token` แล้วอัปเดตฐานข้อมูล
* **Logout (`POST /auth/logout`):** ส่ง `refresh_token` ไปยัง OIDC `revocation_endpoint` เพื่อยกเลิกสิทธิ์ และล้างข้อมูล Token ในตาราง `oauth_session`

---

## 5. ข้อกำหนด OpenAI Responses API & JSON Schemas (`src/lib/server/openai.js`)

การเรียกใช้งาน AI ทุกคำสั่งต้องส่งไปที่ `POST https://api.openai.com/v1/responses` โดยแนบ Header `Authorization: Bearer <access_token>` และกำหนด `store: false`

### 5.1 แตกบทละครเป็นตารางช็อต (`POST /api/shots/generate`)
* **ข้อมูลนำเข้า (Input):** `raw_script`, `project.global_style_prompt` และรายการ `assets` ที่ถูกเลือก (รวมคำบรรยายหน้าตาตัวละครหลักเข้ากับชุดย่อยอัตโนมัติ)
* **กฎการทำงานของ System Prompt:**
  1. แตกบทเป็น 8–15 ช็อตแนวตั้ง (`9:16`) ตามจังหวะละครสั้น (เปิดฉากดึงดูดใน 3 วินาทีแรก และตัดจบค้างคาท้ายตอน)
  2. ตั้งค่า `is_extend = true` เมื่อช็อตนั้นต่อเนื่องจากมุมกล้องเดิมของช็อตก่อนหน้าโดยไม่ต้องสร้างคีย์เฟรมใหม่
  3. ตั้งค่า `is_lipsync = true` เฉพาะช็อต Close-up บทพูดสำคัญ (ไม่เกิน 3–4 ช็อตต่อตอน) ส่วนประโยคอื่นให้สลับไปเป็น Reaction Shot หรือมุมถ่ายข้ามไหล่
  4. รักษาความต่อเนื่องของตำแหน่งยืนและสิ่งของในมือจากช็อตก่อนหน้า
  5. เขียน `video_prompt` ด้วยภาษามุมกล้องภาพยนตร์ที่ปลอดภัย เลี่ยงคำรุนแรงเพื่อไม่ให้ติดระบบตรวจสอบความปลอดภัยของโมเดลวิดีโอ

* **JSON Schema (`text.format`):**
```json
{
  "type": "json_schema",
  "name": "episode_shot_breakdown",
  "strict": true,
  "schema": {
    "type": "object",
    "properties": {
      "shots": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "shot_order": { "type": "integer" },
            "shot_size": { "type": "string" },
            "used_tags": {
              "type": "array",
              "items": { "type": "string" }
            },
            "is_extend": { "type": "boolean" },
            "is_lipsync": { "type": "boolean" },
            "dialogue": { "type": "string" },
            "image_prompt": { "type": "string" },
            "video_prompt": { "type": "string" },
            "audio_prompt": { "type": "string" }
          },
          "required": [
            "shot_order",
            "shot_size",
            "used_tags",
            "is_extend",
            "is_lipsync",
            "dialogue",
            "image_prompt",
            "video_prompt",
            "audio_prompt"
          ],
          "additionalProperties": false
        }
      }
    },
    "required": ["shots"],
    "additionalProperties": false
  }
}
```

### 5.2 ระบบแก้ Prompt ติดบล็อกและแก้ไขรายช็อต (`POST /api/shots/rewrite`)
* **Payload:** `{ shotId, mode: 'safe_rewrite' | 'custom_edit', userInstruction? }`
* **การทำงาน:** ส่งข้อมูลช็อตเป้าหมายพร้อมบริบทของ `shot_order - 1` ไปให้ Responses API หากเป็นโหมด `safe_rewrite` ระบบจะปรับแก้คำบรรยายที่มีความรุนแรงหรือสุ่มเสี่ยง ให้กลายเป็นมุมกล้องทางอ้อม (เช่น มุมถ่ายข้ามไหล่ เงาสะท้อน หรือสีหน้าปฏิกิริยา) โดยยังคงความหมายเดิมของเนื้อเรื่องไว้

### 5.3 ระบบรวม 4 ช็อตเป็น Contact Sheet (`POST /api/shots/grid`)
* **Payload:** `{ shotIds: [id1, id2, id3, id4] }`
* **การทำงาน:** รวบ Image Prompt ของ 4 ช็อตที่เกิดในฉากเดียวกันเข้าเป็นคำสั่งเดียวในรูปแบบ `2x2 contact sheet grid` เพื่อนำไปเจนภาพใน Omni 1.2 ครั้งเดียวได้ 4 คีย์เฟรมที่แสงและหน้าตาตัวละครตรงกันทั้งหมด

---

## 6. คู่มือขั้นตอนการใช้งานจริง (Production Workflow)

แนะนำให้จัดหน้าต่างโปรแกรม **Prompt Studio ไว้ซีกซ้าย** และเปิดเบราว์เซอร์ **Google Flow ไว้ซีกขวา (Split Screen)**

### เฟสที่ 1: ตั้งค่าโปรเจกต์ (ทำครั้งเดียวต่อเรื่อง)
1. **เชื่อมต่อบัญชี:** เปิดแอปและกด **Continue with ChatGPT** เพื่อรับสิทธิ์ใช้งาน OAuth Token
2. **ตั้งค่า Style:** สร้างโปรเจกต์ใหม่และระบุ `Global Style` (เช่น `Vertical 9:16, 35mm cinematic drama, warm moody lighting`)
3. **สร้างคลัง Asset:** อัปโหลดภาพ Character Sheet 3 มุมของตัวละครทุกชุด และภาพฉากหลังเปล่าทั้งหมดลงในหน้า **Asset Bible**

### เฟสที่ 2: ลูปการผลิตแต่ละตอน (ทำซ้ำทุก EP ใช้เวลา ~20–30 นาที/ตอน)
1. **แตกบทเป็นตารางช็อต (1 นาที):** วางบทละครสั้นลงในช่องซ้ายมือ ติ๊กเลือกตัวละครและฉากที่ปรากฏในตอนนี้ แล้วกดปุ่ม **Generate Shot List**
2. **สร้างคีย์เฟรมใน Google Flow (5–10 นาที):**
   * เปิดโหมดสร้างภาพ (**Omni 1.2**) สัดส่วน `9:16`
   * **ช็อตทั่วไป:** คลิกลากรูป Reference จากแถวช็อตนั้นไปวางใน Flow -> กด **Copy Image Prompt** -> กด Generate
   * **ช็อตต่อเนื่องในฉากเดิม:** ติ๊กเลือก 4 แถวติดกัน -> กด **รวม 4 ช็อตเป็น Contact Sheet** -> นำไปเจนภาพเดียวแล้วครอปแยก
3. **สร้างวิดีโอและต่อคลิป (10–15 นาที):**
   * สลับโหมดใน Google Flow ไปที่ **Veo / Scenebuilder**
   * **ช็อตเปิดฉากใหม่:** อัปโหลดคีย์เฟรม -> กด **Copy Video Prompt** -> กดสร้างวิดีโอ
   * **ช็อตที่มีป้าย `⏩ Extend`:** ไม่ต้องอัปโหลดภาพใหม่ ให้ใช้เฟรมสุดท้ายของคลิปก่อนหน้าใน Flow ต่อคลิปทันที แล้ววาง Video Prompt ของช็อตถัดไป
   * หากติดแจ้งเตือนความปลอดภัย ให้กดปุ่ม **Veo Safe-Rewrite** ในแถวนั้นเพื่อรับ Prompt ที่ปรับแก้แล้วนำไปเจนใหม่
4. **สร้างเสียงพากย์และประกอบร่าง (5 นาที):**
   * กดปุ่ม **Export Voice Script** เพื่อคัดลอกบทพูดแยกตามตัวละครพร้อมแท็กอารมณ์ ไปเจนเสียงในเครื่องมือพากย์เสียง AI (เช่น ElevenLabs)
   * นำเฉพาะคลิปและเสียงของช็อตที่ติดป้าย **`Lip-Sync`** ไปรันปากขยับ
   * กด **Export SRT** นำไฟล์ซับไตเติล คลิปวิดีโอทั้งหมด และไฟล์เสียง โยนลง Template ใน **CapCut** ใส่ซาวด์เอฟเฟกต์ และ Export เป็นไฟล์สำเร็จรูป

---

## 7. ลำดับการพัฒนาโค้ด (Implementation Roadmap)
1. สร้างโปรเจกต์ SvelteKit (`npx sv create`) และติดตั้งแพ็กเกจ `better-sqlite3`, `openai` และ Tailwind CSS
2. สร้างไฟล์ `src/lib/server/db.js` เพื่อเชื่อมต่อ SQLite และสร้างตารางอัตโนมัติ
3. สร้างระบบยืนยันตัวตน `src/lib/server/oauth.js` และเส้นทาง `/auth/{login,callback,logout}`
4. พัฒนาหน้าจัดการคลังทรัพยากร `/projects/[projectId]/assets` และ API `/api/upload`
5. พัฒนาโมดูลเรียก AI `src/lib/server/openai.js` และ API `/api/shots/{generate,rewrite,grid}`
6. สร้างหน้าจอหลัก Split-Screen Studio (`episodes/[episodeId]/+page.svelte`) พร้อมระบบลากรูป Reference และตัวส่งออกไฟล์ `.srt` / บทพากย์