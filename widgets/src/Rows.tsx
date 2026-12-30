// The rows of a table that a number was added up from, as they are in the source.
import type { MetricRows } from '@canvas/design/metrics';
import { Says } from './Answered.tsx';
import { Scrolls } from './DataTable.tsx';
import { fieldName, isError, valueText } from './text.ts';

export function Rows({ name, rows: { fields, rows, count } }: { name: string; rows: MetricRows }) {
  if (!rows.length) return <Says>Nothing here.</Says>;
  const isNumber = fields.map((_, i) => rows.some((row) => typeof row[i] === 'number'));
  const more = count - rows.length;
  return (
    <div className="db-table">
      <Scrolls name={name} tabIndex={0}>
        <table>
          <thead>
            <tr>
              {fields.map((field, i) => (
                <th key={field} scope="col" data-number={isNumber[i] || undefined}>
                  {fieldName(field)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((value, i) => (
                  <td key={fields[i]} data-text={!isNumber[i] || undefined}>
                    {isError(value) ? <span className="db-failed">Error</span> : valueText(value)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Scrolls>
      <div className="db-under">
        <p>
          {more > 0
            ? `The first ${rows.length.toLocaleString('en-US')} of ${count.toLocaleString('en-US')} rows.`
            : `${count.toLocaleString('en-US')} ${count === 1 ? 'row' : 'rows'}.`}
        </p>
      </div>
    </div>
  );
}
