// A Notion journal as the importer leaves it (PLAN.md P14.8), small but with every trap of a real
// one: a year page and month toggles outside it, a database of week pages per month, a week cut
// by the year's end, a label slip, rows without a date, a week page without a table, a copied
// week page whose mentions point to its own copy of a heading, a heading naming a day, and a
// paragraph that is not part of the journal.
import { randomUUID } from 'node:crypto';
import { createDatabaseProps } from '@mynote/model';
import type { ImportBlock } from '@mynote/store';

type Inline = Record<string, unknown>;
const text = (value: string, styles: Record<string, unknown> = {}): Inline => ({
  type: 'text',
  text: value,
  styles,
});
const mention = (targetId: string): Inline => ({ type: 'mention', targetId });

function block(type: string, content: Inline[] | null, children: ImportBlock[] = [], props = {}) {
  return { id: randomUUID(), type, props, content, children } satisfies ImportBlock;
}
const paragraph = (value: string) => block('paragraph', [text(value)]);
const page = (title: string, children: ImportBlock[]) => block('page', null, children, { title });
const toggle = (title: string, children: ImportBlock[]) =>
  block('toggleListItem', [text(title)], children);
const heading = (title: string, children: ImportBlock[]) =>
  block('toggleHeading', [text(title)], children, { level: 3 });

/** A two-column table of days: a label cell and a writing cell per row. */
function days(rows: [Inline[] | string, Inline[] | string][]): ImportBlock {
  const cell = (value: Inline[] | string) => ({
    id: randomUUID(),
    content: typeof value === 'string' ? (value ? [text(value)] : []) : value,
  });
  return {
    id: randomUUID(),
    type: 'table',
    props: {},
    content: {
      columns: [{ id: randomUUID(), width: 80 }, { id: randomUUID() }],
      rows: rows.map(([label, body]) => ({ id: randomUUID(), cells: [cell(label), cell(body)] })),
    },
    children: [],
  };
}

function database(records: ImportBlock[]): ImportBlock {
  return {
    id: randomUUID(),
    type: 'database',
    props: createDatabaseProps('table'),
    content: null,
    children: records,
  };
}

export interface NotionJournal {
  root: ImportBlock;
  ids: {
    root: string;
    decemberWeek5: string;
    januaryWeek1: string;
    januaryWeek2: string;
    januaryWeek3: string;
    januaryWeek4: string;
    /** "Chuyện đi làm" in January's week 1, and its copy in week 4. */
    workHeading: string;
    workHeadingCopy: string;
    /** "Suy ngẫm 30/12", beside December's last week. */
    datedHeading: string;
    stray: string;
  };
}

/** A fresh journal (new IDs each time). Its dates fall from 29 Dec 2025 to 25 Jan 2026. */
export function notionJournal(): NotionJournal {
  const datedHeading = heading('Suy ngẫm 30/12', [paragraph('Một năm nhìn lại.')]);
  const decemberWeek5 = page('Tuần 5', [
    days([
      ['29/12\nmệt', '- Sáng đi làm\n- Chiều họp\nnối dòng trên'],
      ['30/12', ''],
      ['31/12', '- Tất niên'],
      ['1/1', '- Đêm giao thừa'],
      ['', ''],
      ['', ''],
      ['', ''],
    ]),
    datedHeading,
  ]);
  const workHeading = heading('Chuyện đi làm', [paragraph('Đi làm là học.')]);
  const januaryWeek1 = page('Tuần 1', [
    workHeading,
    days([
      ['', ''],
      ['', ''],
      ['', ''],
      ['1/1', '- Năm mới'],
      ['2/1 - vui', [text('- Ngẫm thêm - '), mention(workHeading.id)]],
      ['3/1', '- Ngủ'],
      ['4/1', ''],
    ]),
  ]);
  const januaryWeek2 = page('Tuần 2 - bận', [
    paragraph('Cả tuần bận.'),
    paragraph('Không kịp viết.'),
  ]);
  const januaryWeek3 = page('Tuần 3', [
    days([
      ['12/1', '- Thứ hai'],
      ['13/1', ''],
      ['8/11', '- Ghi nhầm ngày'],
      ['15/1', ''],
      ['', '- Không có ngày'],
      ['17/1', ''],
      ['18/1', '- Chủ nhật'],
    ]),
  ]);
  // Duplicated in Notion: its rows mention the copy's own heading, and one block is new.
  const workHeadingCopy = heading('Chuyện đi làm', [paragraph('Đi làm là học.')]);
  const januaryWeek4 = page('Tuần 4', [
    workHeadingCopy,
    days([
      ['', ''],
      ['', ''],
      ['', ''],
      ['1/1', '- Năm mới'],
      ['2/1 - vui', [text('- Ngẫm thêm - '), mention(workHeadingCopy.id)]],
      ['3/1', '- Ngủ'],
      ['4/1', ''],
    ]),
    paragraph('Chỉ ở bản sao'),
  ]);
  const stray = paragraph('Video hay');
  const root = page('Nhật ký', [
    page('2025', [toggle('Tháng 12', [database([decemberWeek5])])]),
    toggle('Tháng 1', [database([januaryWeek1, januaryWeek2, januaryWeek3, januaryWeek4])]),
    stray,
  ]);
  return {
    root,
    ids: {
      root: root.id,
      decemberWeek5: decemberWeek5.id,
      januaryWeek1: januaryWeek1.id,
      januaryWeek2: januaryWeek2.id,
      januaryWeek3: januaryWeek3.id,
      januaryWeek4: januaryWeek4.id,
      workHeading: workHeading.id,
      workHeadingCopy: workHeadingCopy.id,
      datedHeading: datedHeading.id,
      stray: stray.id,
    },
  };
}
