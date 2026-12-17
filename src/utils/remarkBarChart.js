import { visit } from "unist-util-visit";

const text = value => ({ type: "text", value });
const element = (tagName, properties, children = []) => ({
  type: "element",
  tagName,
  properties,
  children,
});

const cellText = node =>
  node.value ?? node.children.map(cellText).join("").trim();

/**
 * A bar-chart fence immediately after a GFM table supplies the axis maximum
 * and unit (e.g. "10 s"). The body is its caption. Use the first column as
 * group labels and plot only columns in that unit, skipping e.g. percentages.
 */
export function remarkBarChart() {
  return (tree, file) => {
    visit(tree, "code", (node, index, parent) => {
      if (node.lang !== "bar-chart") return;
      const table = parent.children[index - 1];
      const [limit, unit] = (node.meta ?? "").split(/\s+/);
      const max = Number(limit);
      if (
        table?.type !== "table" ||
        !node.value.trim() ||
        !unit ||
        !Number.isFinite(max) ||
        max <= 0
      )
        file.fail(
          "A bar chart needs a preceding table, caption, positive maximum and unit",
          node
        );

      const [header, ...rows] = table.children.map(row =>
        row.children.map(cellText)
      );
      const suffix = " " + unit;
      const columns = header.flatMap((name, i) =>
        i > 0 && rows.some(row => row[i]?.endsWith(suffix)) ? [{ name, i }] : []
      );
      if (!columns.length || columns.length > 5)
        file.fail("Expected one to five series in " + unit, node);

      const legend = columns.map(({ name }, series) =>
        element("span", { dataSeries: series }, [text(name)])
      );
      const groups = rows.map(row => {
        const bars = columns.map(({ name, i }, series) => {
          const label = row[i] ?? "";
          const raw = label.slice(0, -suffix.length);
          const value = Number(raw);
          if (
            !label.endsWith(suffix) ||
            !/^\d+(\.\d+)?$/.test(raw) ||
            value > max
          )
            file.fail(
              `Invalid or out-of-range value for ${row[0]} / ${name}: ${label}`,
              node
            );

          return element("div", { dataSeries: series }, [
            element("span", {}, [text(name)]),
            element("span", { className: ["bar-track"] }, [
              element("span", { style: `width:${(value * 100) / max}%` }),
            ]),
            element("span", {}, [text(label)]),
          ]);
        });
        return element("div", { className: ["bar-group"] }, [
          element("strong", {}, [text(row[0])]),
          ...bars,
        ]);
      });

      // The original table provides the accessible data, including any derived columns.
      parent.children[index] = {
        type: "barChart",
        data: {
          hName: "figure",
          hProperties: {
            className: ["bar-chart", "not-prose"],
            dataPagefindIgnore: true,
          },
          hChildren: [
            element("figcaption", {}, [text(node.value)]),
            element("div", { ariaHidden: "true" }, [
              element("div", { className: ["bar-legend"] }, legend),
              ...groups,
            ]),
          ],
        },
      };
    });
  };
}
