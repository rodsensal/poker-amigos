# Mesa de póker privada (sin registro)

Mesa de Texas Hold'em para jugar con amigos usando fichas ficticias. Nadie necesita cuenta: cada uno entra con el enlace y elige un apodo.

- Hasta 9 jugadores por mesa, con tantas mesas a la vez como quieras.
- Torneos híper-turbo (niveles de 3 min), turbo (5), regular (10) y lento (20): las ciegas suben solas, el reloj se para en las pausas y la mesa anuncia eliminaciones y campeón. También hay partida con ciegas fijas.
- El anfitrión acepta a cada jugador, reparte, pausa, cambia ciegas y tipo de torneo, sube o baja de nivel, fija las fichas de cualquiera, expulsa y empieza un torneo nuevo. Nadie más puede conseguir fichas: quien se levanta y vuelve recupera las mismas que tenía.
- Tiempo por turno (15–90 s o sin límite): si se acaba, el jugador pasa o se retira solo; dos veces seguidas y queda ausente. Barra fija con la cuenta atrás hasta la subida de ciegas y aviso un minuto antes.
- Sonidos generados en el navegador (cartas, fichas, tu turno, últimos segundos, subida de nivel, eliminaciones). Las jugadas de los demás suenan más graves y apagadas que las tuyas. Botón de silencio.
- Pensada para el móvil: botones grandes en un panel fijo abajo, panel de subida con atajos y +/−, y la pantalla no se apaga mientras juegas.
- Avatares: un animal con el color de fondo que quieras o tu propia foto (se recorta y solo se usa en tu mesa).
- 10 reacciones (😂 😎 😱 😡 😭 🤔 👍 👏 🔥 🍀) que saltan sobre tu asiento para que todos las vean.
- Mesa de casino con efectos: las cartas salen del centro, las fichas vuelan al bote y al ganador, la mano ganadora se ilumina con el nombre de la jugada y sale confeti cuando ganas un bote grande o el torneo.
- Pre-acciones mientras esperas tu turno («Pasar / Retirarse», «Pasar», «Igualar», «Igualar cualquiera») y baraja de 4 colores opcional.
- Botón del ojo para «Ocultar mis cartas»: se ven boca abajo y se miran manteniendo pulsado.
- Cada jugador solo recibe sus propias cartas; registro de jugadas y tabla de resultados.

No usa dependencias: solo hace falta Node.js 18 o superior.

## Probarlo en tu ordenador

```bash
node server.js
```

Abre http://localhost:3000. Si tus amigos están en tu misma wifi, pueden entrar con la IP de tu ordenador, por ejemplo `http://192.168.1.20:3000`.

## Publicarlo gratis en Render (unos 10 minutos)

1. Crea una cuenta en https://github.com y un repositorio nuevo, por ejemplo `poker-amigos`. Usa **Add file → Upload files** y sube `server.js`, `package.json`, `README.md` y la carpeta `public` con su `index.html`.
2. Crea una cuenta en https://render.com (puedes entrar con GitHub).
3. Pulsa **New → Web Service** y elige tu repositorio.
4. Configúralo así:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
   - **Instance type:** Free
5. Pulsa **Create Web Service**. En uno o dos minutos tendrás una dirección como `https://poker-amigos.onrender.com`. Esa es la que compartes.

### Limitaciones del plan gratuito de Render

- Si nadie usa el servicio durante unos 15 minutos, se duerme. La siguiente visita tarda alrededor de un minuto en cargar.
- Las mesas se guardan en memoria. Si el servicio se duerme o se reinicia, se borran y hay que crear una mesa nueva. Durante una partida no pasa, porque hay gente conectada.

### Actualizar la mesa publicada

Si conectaste el repositorio como **Public Git Repository**, Render no se actualiza solo: después de cambiar los archivos en GitHub, entra en el servicio y pulsa **Manual Deploy → Deploy latest commit**.

Railway, Fly.io o cualquier VPS con Node también sirven. Basta con ejecutar `node server.js`; el puerto se toma de la variable `PORT`.

## Cómo se juega

1. Escribe tu apodo, elige ciegas y fichas, y pulsa **Crear mesa**.
2. Pulsa **Copiar enlace** y pásalo por WhatsApp.
3. Cada amigo abre el enlace, escribe su apodo y pulsa **Sentarse** en un asiento libre.
4. Acepta a cada jugador en la barra amarilla y pulsa **Empezar torneo** (o **Repartir mano**). Con el reparto automático activado, las siguientes manos empiezan solas a los 7 segundos.

Tu identidad se guarda en el navegador. Si recargas la página vuelves a tu sitio. Para controlar la mesa desde otro dispositivo, usa **Copiar enlace de anfitrión** en el panel del anfitrión (no lo compartas).
