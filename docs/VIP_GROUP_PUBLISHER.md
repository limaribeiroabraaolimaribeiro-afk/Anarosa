# Publicação de ofertas no Clube VIP

O `vip-group-publisher` reutiliza a instância Evolution `anarosa`, o grupo oficial configurado e a autenticação do worker VIP. O histórico `vip_group_posts` permanece de uso exclusivamente server-side.

## Painel
Gestão → Clube VIP → Marketing → Publicar no grupo VIP. Conferir o destino, escrever uma mensagem, opcionalmente selecionar MP4 (até 5 MiB), revisar a prévia e confirmar. O backend valida sessão Supabase e autorização vigente (`owner` / `legacy_admin`), com a mesma verificação de sessão do `admin-vip-club`.

- Vídeo e mensagem vão juntos como legenda (`sendMedia`), não como URL pública. Texto permanece `sendText`.
- Arquivos aceitos: MP4, tamanho máximo 5 MiB, tipo e cabeçalho ftyp verificados; corpo da requisição limitado. Legenda até 1024 caracteres.
- O vídeo é transitório; não é salvo em bucket público nem inserido em Git. Chave única deriva do hash dos bytes, legenda e destino confirmado. A ação exige confirmação e revisão do grupo; vínculo/participação são repetidamente verificados. Registro passa de queued a sending atomicamente; duplicatas não disparam novo envio.
- O estado sent exige ID, JID, fromMe e, para vídeo, confirmação do tipo videoMessage. Estados incertos ou sending interrompidos exigem revisão manual; não reenviar automaticamente. Histórico lista os 25 últimos registros. Convites individuais não são alterados.
- Worker legado continua autorizado somente por sua credencial interna; apenas administradores podem iniciar novos posts pelo painel.

## Testes
A partir de `supabase/functions/vip-group-publisher`, rode `node --experimental-strip-types media.test.mjs` e `node --experimental-strip-types integration.test.mjs` em Node 24. São testes totalmente locais, com bytes sintéticos e Evolution/DB simulados. Não enviam mensagens externas.
