const answer = document.querySelector('#answer');
const fileInput = document.querySelector('#file');
const send = document.querySelector('#send');

async function showResponse(response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Ошибка запроса');
  answer.textContent = JSON.stringify(data, null, 2);
}

document.querySelector('#health').onclick = async () => {
  try { await showResponse(await fetch('/api/health')); }
  catch (error) { answer.textContent = error.message; }
};

document.querySelector('#upload').onsubmit = async (event) => {
  event.preventDefault(); // Не перезагружать страницу при отправке формы.
  const file = fileInput.files[0];
  if (!file) { answer.textContent = 'Выберите файл'; return; }
  const data = new FormData();
  data.append('file', file);
  send.disabled = true;
  answer.textContent = 'Отправка…';
  try {
    await showResponse(await fetch('/api/inspect', { method: 'POST', body: data }));
  } catch (error) { answer.textContent = error.message; }
  finally { send.disabled = false; }
};
