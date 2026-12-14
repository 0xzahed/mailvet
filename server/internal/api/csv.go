package api

import (
	"bytes"
	"encoding/csv"
	"errors"
	"net/http"
	"strings"
	"time"

	"verimail/server/internal/verify"
)

// CSVResultColumns are appended to the uploaded file, matching the npm CLI.
var CSVResultColumns = []string{
	"verimail_status",
	"verimail_reasons",
	"verimail_normalized",
	"verimail_suggestion",
}

type csvResponse struct {
	Column     string          `json:"column"`
	Rows       int             `json:"rows"`
	Summary    verify.Summary  `json:"summary"`
	Results    []verify.Result `json:"results"`
	CSV        string          `json:"csv"`
	DurationMs int64           `json:"durationMs"`
}

func (s *server) verifyCSV(r *http.Request, text string, checkDNS bool, forcedColumn string) (csvResponse, error) {
	text = strings.TrimPrefix(text, "\uFEFF")
	if strings.TrimSpace(text) == "" {
		return csvResponse{}, errEmptyCSV
	}

	reader := csv.NewReader(strings.NewReader(text))
	reader.FieldsPerRecord = -1
	reader.LazyQuotes = true
	rows, err := reader.ReadAll()
	if err != nil {
		return csvResponse{}, errors.New("could not parse the CSV")
	}
	if len(rows) == 0 {
		return csvResponse{}, errEmptyCSV
	}

	header := rows[0]
	dataRows := rows[1:]
	if len(dataRows) > s.cfg.MaxCSVRows {
		return csvResponse{}, errTooManyRows
	}

	index := -1
	if forcedColumn != "" {
		index = findHeaderIndex(header, forcedColumn)
	}
	if index < 0 {
		index = findEmailColumn(header, dataRows)
	}
	if index < 0 {
		return csvResponse{}, errNoEmailColumn
	}

	started := time.Now()
	addresses := make([]string, 0, len(dataRows))
	seen := make(map[string]struct{}, len(dataRows))
	for _, row := range dataRows {
		value := strings.TrimSpace(cell(row, index))
		if value == "" {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		addresses = append(addresses, value)
	}

	results := verify.Verify(r.Context(), addresses, s.options(checkDNS))
	byEmail := make(map[string]verify.Result, len(results))
	for _, result := range results {
		byEmail[strings.TrimSpace(result.Email)] = result
	}

	var buffer bytes.Buffer
	writer := csv.NewWriter(&buffer)
	_ = writer.Write(append(append([]string{}, header...), CSVResultColumns...))

	kept := make([]verify.Result, 0, len(results))
	for _, row := range dataRows {
		value := strings.TrimSpace(cell(row, index))
		result, ok := byEmail[value]
		if ok {
			kept = append(kept, result)
		}

		record := make([]string, 0, len(header)+len(CSVResultColumns))
		for column := range header {
			record = append(record, cell(row, column))
		}
		if !ok {
			record = append(record, "", "", "", "")
		} else {
			record = append(record,
				string(result.Status),
				joinReasons(result),
				deref(result.Normalized),
				result.Suggestion,
			)
		}
		_ = writer.Write(record)
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		return csvResponse{}, errors.New("could not write the CSV")
	}

	return csvResponse{
		Column:     header[index],
		Rows:       len(dataRows),
		Summary:    verify.Summarize(kept),
		Results:    kept,
		CSV:        buffer.String(),
		DurationMs: time.Since(started).Milliseconds(),
	}, nil
}

func cell(row []string, index int) string {
	if index < 0 || index >= len(row) {
		return ""
	}
	return row[index]
}

func joinReasons(result verify.Result) string {
	parts := make([]string, 0, len(result.Reasons))
	for _, reason := range result.Reasons {
		parts = append(parts, string(reason))
	}
	return strings.Join(parts, "|")
}

func deref(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func findHeaderIndex(header []string, name string) int {
	wanted := strings.ToLower(strings.TrimSpace(name))
	for i, column := range header {
		if strings.ToLower(strings.TrimSpace(column)) == wanted {
			return i
		}
	}
	return -1
}

func isExactEmailHeader(name string) bool {
	normalized := strings.ToLower(strings.TrimSpace(name))
	switch normalized {
	case "email", "e-mail", "mail", "email address", "email_address", "emailaddress":
		return true
	}
	return false
}

func hasMailHint(name string) bool {
	normalized := strings.ToLower(name)
	return strings.Contains(normalized, "email") || strings.Contains(normalized, "mail")
}

func looksLikeEmail(value string) bool {
	at := strings.IndexByte(value, '@')
	if at <= 0 || at == len(value)-1 {
		return false
	}
	domain := value[at+1:]
	if !strings.Contains(domain, ".") {
		return false
	}
	return !strings.ContainsAny(value, " \t\",;")
}

func findEmailColumn(header []string, dataRows [][]string) int {
	for i, name := range header {
		if isExactEmailHeader(name) {
			return i
		}
	}
	for i, name := range header {
		if hasMailHint(name) {
			return i
		}
	}
	for i := range header {
		total, matching := 0, 0
		for _, row := range dataRows {
			value := strings.TrimSpace(cell(row, i))
			if value == "" {
				continue
			}
			total++
			if looksLikeEmail(value) {
				matching++
			}
		}
		if total > 0 && float64(matching)/float64(total) >= 0.6 {
			return i
		}
	}
	return -1
}
