// «Who’s building it?» (docs/design/DESIGN.md «Лендинг `/`»): вопрос — чужие слова, печатью; обводит его и отвечает перо.
import './who.css';
import { Pen, Struck, Wordmark } from '../ink/marks';
import { Both } from '../ink/scroll';

/** Цитата — из docs/spec/sources/HACKATHON.md, 6 декабря; многоточие — пропуск в ней. */
export function Who() {
  return (
    <section className="who">
      <figure>
        <figcaption className="print-lead">@lofitheyeti asked</figcaption>
        <Both as="blockquote" at={0.96} className="big">A bad trade detector…<br /><Struck state="around">Who’s building it?</Struck></Both>
      </figure>
      <Both as="p" at={0.97} className="did"><Pen>we did</Pen></Both>
      <Both at={0.96} part={0.5}><Wordmark /></Both>
    </section>
  );
}
