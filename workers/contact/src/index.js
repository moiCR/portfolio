const MAX_BODY_BYTES = 10 * 1024;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const escapeHtml = (value) =>
	String(value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');

const getAllowedOrigins = (env) =>
	String(env.ALLOWED_ORIGINS || 'https://moicr.dev')
		.split(',')
		.map((origin) => origin.trim())
		.filter(Boolean);

const corsHeaders = (request, env) => {
	const origin = request.headers.get('Origin') || '';
	const allowed = getAllowedOrigins(env);
	const matchedOrigin = allowed.includes(origin) ? origin : allowed[0];

	return {
		'Access-Control-Allow-Origin': matchedOrigin,
		'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
		'Access-Control-Allow-Headers': 'Content-Type',
		'Access-Control-Max-Age': '86400',
		Vary: 'Origin',
	};
};

const jsonResponse = (data, status, request, env) =>
	new Response(JSON.stringify(data), {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			...corsHeaders(request, env),
		},
	});

const readLimitedJson = async (request) => {
	const contentLength = Number(request.headers.get('content-length') || '0');
	if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
		return { tooLarge: true };
	}

	const reader = request.body?.getReader();
	if (!reader) {
		return { invalid: true };
	}

	const chunks = [];
	let totalBytes = 0;

	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		totalBytes += value.byteLength;
		if (totalBytes > MAX_BODY_BYTES) {
			await reader.cancel();
			return { tooLarge: true };
		}
		chunks.push(value);
	}

	const merged = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}

	try {
		const text = new TextDecoder().decode(merged);
		return { data: JSON.parse(text) };
	} catch {
		return { invalid: true };
	}
};

export default {
	async fetch(request, env) {
		if (request.method === 'OPTIONS') {
			return new Response(null, {
				status: 204,
				headers: corsHeaders(request, env),
			});
		}

		if (request.method === 'GET') {
			return jsonResponse({ ok: true, service: 'portfolio-contact' }, 200, request, env);
		}

		if (request.method !== 'POST') {
			return jsonResponse({ ok: false, error: 'method_not_allowed' }, 405, request, env);
		}

		const parsed = await readLimitedJson(request);
		if (parsed.tooLarge) {
			return jsonResponse({ ok: false, error: 'payload_too_large' }, 413, request, env);
		}
		if (parsed.invalid || !parsed.data || typeof parsed.data !== 'object') {
			return jsonResponse({ ok: false, error: 'invalid_json' }, 400, request, env);
		}

		const name = typeof parsed.data.name === 'string' ? parsed.data.name.trim() : '';
		const email = typeof parsed.data.email === 'string' ? parsed.data.email.trim() : '';
		const message = typeof parsed.data.message === 'string' ? parsed.data.message.trim() : '';
		const website = typeof parsed.data.website === 'string' ? parsed.data.website.trim() : '';

		if (website.length > 0) {
			console.log(JSON.stringify({ event: 'honeypot_triggered' }));
			return jsonResponse({ ok: true }, 200, request, env);
		}

		if (
			name.length < 2 ||
			name.length > 100 ||
			email.length > 254 ||
			!EMAIL_REGEX.test(email) ||
			message.length < 5 ||
			message.length > 4000
		) {
			return jsonResponse({ ok: false, error: 'validation_error' }, 400, request, env);
		}

		if (!env.CONTACT_TO || !env.EMAIL) {
			console.error(JSON.stringify({ event: 'server_misconfigured' }));
			return jsonResponse({ ok: false, error: 'server_misconfigured' }, 500, request, env);
		}

		const fromEmail = env.FROM_EMAIL || 'contact@moicr.dev';
		const fromName = env.FROM_NAME || 'Portafolio moicr.dev';
		const subject = `[moicr.dev] Mensaje de ${name}`;
		const text = `Nombre: ${name}\nCorreo: ${email}\n\nMensaje:\n${message}`;
		const html = `
			<div style="font-family: ui-sans-serif, system-ui, sans-serif; line-height: 1.6; color: #18181b;">
				<p style="margin: 0 0 12px;"><strong>Nombre:</strong> ${escapeHtml(name)}</p>
				<p style="margin: 0 0 16px;"><strong>Correo:</strong> ${escapeHtml(email)}</p>
				<p style="margin: 0 0 8px;"><strong>Mensaje:</strong></p>
				<div style="white-space: pre-wrap; padding: 12px 16px; border-left: 2px solid #e4e4e7; background: #fafafa;">${escapeHtml(message)}</div>
			</div>
		`.trim();

		try {
			const result = await env.EMAIL.send({
				from: { email: fromEmail, name: fromName },
				to: env.CONTACT_TO,
				replyTo: { email, name },
				subject,
				text,
				html,
			});

			console.log(
				JSON.stringify({
					event: 'contact_sent',
					messageId: result?.messageId ?? null,
				})
			);

			return jsonResponse({ ok: true }, 200, request, env);
		} catch (error) {
			console.error(
				JSON.stringify({
					event: 'contact_error',
					message: error instanceof Error ? error.message : String(error),
					code: error && typeof error === 'object' && 'code' in error ? error.code : null,
				})
			);
			return jsonResponse({ ok: false, error: 'send_failed' }, 500, request, env);
		}
	},
};
