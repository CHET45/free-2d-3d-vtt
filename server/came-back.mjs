// Why the table stands where the GM did not leave it, and what became of the archive he opened: tools/run.mjs starts the server anew with one of these, and every GM
// page that connects is told (`notice` of server/server.mjs). Russian, like all the server sends: the page and the window
// translate them (engine/gm/lang/en.ts, server/lang/window-en.ts).

export const notBuilt = (scene, back, why) => `Сцена «${scene}» не собралась, стол вернулся на «${back}»: ${why}`;
export const notStarted = (scene, back) => `Сцена «${scene}» не запустилась, стол вернулся на «${back}». Причина — в окне сервера.`;
export const opened = (kept, privateLeft) => (privateLeft > 0 ? `Открыта кампания из архива. Прежняя лежит в папке ${kept}. Личных строк журнала осталось в архиве: ${privateLeft}.`
  : `Открыта кампания из архива. Прежняя лежит в папке ${kept}.`);
/** No server started on the campaign of the archive. */
export const OPENED_BACK = 'Кампания из архива не запустилась, стол вернул прежнюю. Причина — в окне сервера.';
export const FELL = 'Сервер упал и поднялся снова. Проверьте последние действия за столом. Если шла запись сессии, начните её ещё раз.';
/** FELL with what the server said as it fell (`survive` of server/server.mjs), when it said anything. */
export const fell = (why) => (why ? `Сервер упал из-за ошибки «${why}» и поднялся снова. Проверьте последние действия за столом. Если шла запись сессии, начните её ещё раз.` : FELL);
