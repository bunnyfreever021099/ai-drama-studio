<script>
	import Icon from '#lib/components/Icon.svelte';
	import { copyToClipboard } from '#lib/utils/dragAsset.js';

	/**
	 * "เชื่อมต่อ AI Agent": how to plug other AI agents into this studio over MCP,
	 * a live connection test, what agents can do, and what they did recently.
	 * @type {{ data: any }}
	 */
	let { data } = $props();

	const NAME = 'ai-drama-studio';
	const GROUPS = /** @type {const} */ ([
		['read', 'ดูข้อมูล', 'text-gh-accent'],
		['add', 'เพิ่มข้อมูล', 'text-gh-success'],
		['edit', 'แก้ไขข้อมูล', 'text-gh-attention']
	]);

	let activity = $state(/** @type {any[]} */ ([]));
	let client = $state('claude-code');
	let copied = $state('');
	/** @type {{ state: 'idle' | 'testing' | 'ok' | 'error', text: string }} */
	let test = $state({ state: 'idle', text: '' });

	$effect(() => {
		activity = data.activity ?? [];
	});

	// Refresh recent activity while the page is open.
	$effect(() => {
		const t = setInterval(async () => {
			try {
				const res = await fetch('/api/agents/activity');
				if (res.ok) activity = (await res.json()).activity;
			} catch {
				// try again next tick
			}
		}, 5000);
		return () => clearInterval(t);
	});

	let url = $derived(data.mcpUrl);
	let token = $derived(Boolean(data.tokenRequired));
	let toolName = $derived(new Map(/** @type {any[]} */ (data.tools).map((t) => [t.name, t.th])));

	let clients = $derived([
		{
			id: 'claude-code',
			label: 'Claude Code',
			where: 'พิมพ์คำสั่งนี้ใน Terminal ที่โฟลเดอร์โปรเจกต์ (เติม --scope user ถ้าอยากใช้ได้ทุกโฟลเดอร์)',
			code: `claude mcp add --transport http ${NAME} ${url}${token ? ' --header "Authorization: Bearer <รหัสของคุณ>"' : ''}`
		},
		{
			id: 'codex',
			label: 'Codex',
			where: 'พิมพ์คำสั่งนี้ใน Terminal',
			code: `codex mcp add ${NAME} --url ${url}${token ? ' --bearer-token-env-var STUDIO_MCP_TOKEN' : ''}`
		},
		{
			id: 'cursor',
			label: 'Cursor',
			where: 'ใส่ในไฟล์ ~/.cursor/mcp.json (หรือ .cursor/mcp.json ในโปรเจกต์)',
			code: JSON.stringify(
				{ mcpServers: { [NAME]: { url, ...(token ? { headers: { Authorization: 'Bearer <รหัสของคุณ>' } } : {}) } } },
				null,
				2
			)
		},
		{
			id: 'vscode',
			label: 'VS Code',
			where: 'ใส่ในไฟล์ .vscode/mcp.json ของโปรเจกต์',
			code: JSON.stringify(
				{ servers: { [NAME]: { type: 'http', url, ...(token ? { headers: { Authorization: 'Bearer <รหัสของคุณ>' } } : {}) } } },
				null,
				2
			)
		},
		{
			id: 'claude-desktop',
			label: 'Claude Desktop',
			where: 'ใส่ในไฟล์ claude_desktop_config.json (ต้องมี Node.js ในเครื่อง) แล้วเปิด Claude Desktop ใหม่',
			code: JSON.stringify(
				{
					mcpServers: {
						[NAME]: {
							command: 'npx',
							args: ['-y', 'mcp-remote', url, ...(token ? ['--header', 'Authorization: Bearer <รหัสของคุณ>'] : [])]
						}
					}
				},
				null,
				2
			)
		},
		{
			id: 'other',
			label: 'อื่นๆ',
			where: 'ใช้ได้กับ agent ทุกตัวที่รองรับ MCP แบบ Streamable HTTP',
			code: JSON.stringify({ [NAME]: { type: 'http', url } }, null, 2)
		}
	]);
	let chosen = $derived(clients.find((c) => c.id === client) ?? clients[0]);

	/** @param {string} text @param {string} key */
	async function copy(text, key) {
		if (await copyToClipboard(text)) {
			copied = key;
			setTimeout(() => copied === key && (copied = ''), 1400);
		}
	}

	async function runTest() {
		test = { state: 'testing', text: 'กำลังทดสอบ...' };
		try {
			const res = await fetch('/mcp', {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
				body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
			});
			const body = await res.json();
			if (res.status === 403 && token) {
				test = { state: 'ok', text: 'เซิร์ฟเวอร์ทำงานอยู่ และต้องใช้รหัสตามที่ตั้งไว้' };
			} else if (!res.ok || body.error) {
				test = { state: 'error', text: body.error?.message ?? `ตอบกลับ ${res.status}` };
			} else {
				test = { state: 'ok', text: `เชื่อมต่อได้ · มีเครื่องมือ ${body.result.tools.length} อย่าง` };
			}
		} catch (err) {
			test = { state: 'error', text: err instanceof Error ? err.message : 'เชื่อมต่อไม่ได้' };
		}
	}

	/** @param {string} iso */
	function timeOf(iso) {
		return new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
	}
</script>

<svelte:head><title>เชื่อมต่อ AI Agent · AI Drama Studio</title></svelte:head>

<div class="min-h-0 flex-1 overflow-y-auto">
	<div class="mx-auto w-full max-w-3xl px-4 py-6">
		<h1 class="text-xl font-semibold text-gh-fg">เชื่อมต่อ AI Agent</h1>
		<p class="mt-1.5 text-sm leading-relaxed text-gh-fg-muted">
			ให้ AI ตัวอื่น เช่น Claude Code, Codex หรือ Cursor เข้ามาดูและเพิ่มข้อมูลในสตูดิโอนี้ได้ ผ่านมาตรฐาน MCP
			แอปนี้ต้องเปิดอยู่ agent ถึงจะเชื่อมต่อได้
		</p>

		<!-- Address + test -->
		<section class="mt-6 rounded-lg border border-gh-border-muted bg-gh-subtle p-4">
			<p class="text-xs font-semibold text-gh-fg">ที่อยู่สำหรับเชื่อมต่อ</p>
			<div class="mt-2 flex flex-wrap items-center gap-2">
				<code class="min-w-0 flex-1 truncate rounded-md border border-gh-border bg-gh-canvas px-3 py-2 font-mono text-sm text-gh-fg">{url}</code>
				<button type="button" class="gh-btn py-2" onclick={() => copy(url, 'url')}>
					<Icon name={copied === 'url' ? 'check' : 'copy'} size={14} />
					{copied === 'url' ? 'คัดลอกแล้ว' : 'คัดลอก'}
				</button>
				<button type="button" class="gh-btn-accent py-2" onclick={runTest} disabled={test.state === 'testing'}>
					ทดสอบการเชื่อมต่อ
				</button>
			</div>
			{#if test.state !== 'idle'}
				<p
					role="status"
					class="mt-2 flex items-center gap-1.5 text-xs {test.state === 'ok'
						? 'text-gh-success'
						: test.state === 'error'
							? 'text-gh-danger'
							: 'text-gh-fg-muted'}"
				>
					{#if test.state === 'ok'}<Icon name="check-circle" size={14} />{:else if test.state === 'error'}<Icon name="alert-circle" size={14} />{/if}
					{test.text}
				</p>
			{/if}
			<p class="mt-3 text-[11px] leading-relaxed text-gh-fg-subtle">
				รับเฉพาะ agent ในเครื่องนี้ (localhost) เว็บไซต์อื่นเรียกไม่ได้
				{#if token}
					· ต้องใส่รหัส (STUDIO_MCP_TOKEN) ทุกครั้ง
				{:else}
					· ถ้าอยากให้ต้องใส่รหัสด้วย ให้เปิดแอปพร้อมตั้งค่า STUDIO_MCP_TOKEN
				{/if}
			</p>
		</section>

		<!-- Setup per agent -->
		<section class="mt-6">
			<h2 class="text-sm font-semibold text-gh-fg">วิธีเชื่อมต่อ</h2>
			<div class="mt-2 flex flex-wrap gap-1.5" role="tablist" aria-label="เลือก agent">
				{#each clients as c (c.id)}
					<button
						type="button"
						role="tab"
						aria-selected={client === c.id}
						onclick={() => (client = c.id)}
						class="rounded-full border px-3 py-1 text-xs font-medium transition-colors {client === c.id
							? 'border-gh-accent bg-gh-accent-emphasis/20 text-gh-fg'
							: 'border-gh-border text-gh-fg-muted hover:border-gh-border-hover hover:text-gh-fg'}"
					>
						{c.label}
					</button>
				{/each}
			</div>
			<div class="mt-3 rounded-lg border border-gh-border-muted bg-gh-canvas">
				<div class="flex items-center gap-2 border-b border-gh-border-muted px-3 py-2">
					<p class="min-w-0 flex-1 text-xs text-gh-fg-muted">{chosen.where}</p>
					<button type="button" class="gh-btn shrink-0 px-2 py-1 text-[11px]" onclick={() => copy(chosen.code, chosen.id)}>
						<Icon name={copied === chosen.id ? 'check' : 'copy'} size={12} />
						{copied === chosen.id ? 'คัดลอกแล้ว' : 'คัดลอก'}
					</button>
				</div>
				<pre class="overflow-x-auto p-3 font-mono text-xs leading-relaxed whitespace-pre text-gh-fg-soft">{chosen.code}</pre>
			</div>
		</section>

		<!-- What agents can do -->
		<section class="mt-6">
			<h2 class="text-sm font-semibold text-gh-fg">agent ทำอะไรได้บ้าง</h2>
			<div class="mt-2 grid gap-3 sm:grid-cols-3">
				{#each GROUPS as [group, label, color] (group)}
					<div class="rounded-lg border border-gh-border-muted bg-gh-subtle p-3">
						<p class="text-xs font-semibold {color}">{label}</p>
						<ul class="mt-2 space-y-1.5">
							{#each data.tools.filter((/** @type {any} */ t) => t.group === group) as t (t.name)}
								<li class="text-xs leading-snug text-gh-fg-soft">
									{t.th}
									<span class="block font-mono text-[10px] text-gh-fg-subtle">{t.name}</span>
								</li>
							{/each}
						</ul>
					</div>
				{/each}
			</div>
			<p class="mt-2 text-[11px] text-gh-fg-subtle">agent ลบข้อมูลไม่ได้ การลบทำได้เฉพาะคุณในแอปนี้</p>
		</section>

		<!-- Recent activity -->
		<section class="mt-6 mb-10">
			<div class="flex items-baseline gap-2">
				<h2 class="text-sm font-semibold text-gh-fg">กิจกรรมล่าสุดของ agent</h2>
				<span class="text-[11px] text-gh-fg-subtle">อัปเดตเอง · ล้างเมื่อปิดแอป</span>
			</div>
			{#if activity.length}
				<ol class="mt-2 divide-y divide-gh-border-muted rounded-lg border border-gh-border-muted">
					{#each activity as a, i (i)}
						<li class="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-xs">
							<span class="w-16 shrink-0 font-mono text-[11px] text-gh-fg-subtle">{timeOf(a.at)}</span>
							<span class="shrink-0 rounded bg-gh-elevated px-1.5 py-0.5 font-mono text-[10px] text-gh-fg-muted">{a.agent}</span>
							<span class="min-w-0 flex-1 text-gh-fg">
								{toolName.get(a.tool) ?? a.tool}
								{#if a.target}<span class="text-gh-fg-subtle"> · {a.target}</span>{/if}
							</span>
							{#if a.ok}
								<span class="flex items-center gap-1 text-gh-success"><Icon name="check" size={12} />สำเร็จ</span>
							{:else}
								<span class="flex items-center gap-1 text-gh-danger" title={a.error}><Icon name="alert-circle" size={12} />ไม่สำเร็จ</span>
							{/if}
						</li>
					{/each}
				</ol>
			{:else}
				<p class="mt-2 rounded-lg border border-dashed border-gh-border p-4 text-center text-xs text-gh-fg-muted">
					ยังไม่มี agent เรียกใช้งาน เมื่อเชื่อมต่อแล้วจะเห็นรายการตรงนี้
				</p>
			{/if}
		</section>
	</div>
</div>
