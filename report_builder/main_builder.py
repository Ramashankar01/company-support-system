import os
import sys
import docx

# Ensure report_builder is on path
sys.path.insert(0, os.path.abspath('d:/customer-support'))

from report_builder.styles import create_report_document
from report_builder.frontmatter import build_frontmatter
from report_builder.chapter1 import build_chapter_1
from report_builder.chapter2 import build_chapter_2
from report_builder.chapter3 import build_chapter_3
from report_builder.chapter4 import build_chapter_4
from report_builder.chapter5 import build_chapter_5
from report_builder.chapter6 import build_chapter_6
from report_builder.references import build_references
from report_builder.appendices import build_appendices
from report_builder.paper_proof import build_paper_proof

def build_complete_report():
    print("Initializing document with MAIT guidelines (A4, 1.25\" L, 1.0\" R/T/B, TNR 12pt, 1.5 spacing)...")
    doc = create_report_document()
    
    print("Building Front Matter (Title, Certificate, Abstract, Ack, TOC, LOT, LOF, Symbols)...")
    build_frontmatter(doc)
    
    print("Building Chapter 1: Introduction (Background, Problem #15, Objectives, SDG Alignment)...")
    build_chapter_1(doc)
    
    print("Building Chapter 2: Literature Survey (NLP, Churn, Multi-Tenancy, Comparative Matrix)...")
    build_chapter_2(doc)
    
    print("Building Chapter 3: Research Methodology & System Architecture (Math modeling, ERD, API specs)...")
    build_chapter_3(doc)
    
    print("Building Chapter 4: Implementation Details (Core, DB, API, Next.js UI, Seed simulation)...")
    build_chapter_4(doc)
    
    print("Building Chapter 5: Experimental Results & Verification (22 test suites, Confusion matrix, ROC, Latency)...")
    build_chapter_5(doc)
    
    print("Building Chapter 6: Conclusion, Summary and Future Scope...")
    build_chapter_6(doc)
    
    print("Building References (35 IEEE formatted references)...")
    build_references(doc)
    
    print("Building Appendices A-D (Prisma schema, API specs, Code listings, Test catalog)...")
    build_appendices(doc)
    
    print("Building Proof of Research Paper Publishing (Complete IEEE Manuscript Draft)...")
    build_paper_proof(doc)
    
    out_path = "d:/customer-support/BTech_CST_Minor_Project_Report_Problem_15.docx"
    print(f"Saving compiled document to {out_path}...")
    doc.save(out_path)
    file_size_mb = os.path.getsize(out_path) / (1024 * 1024)
    print(f"Report successfully compiled! File size: {file_size_mb:.2f} MB")
    return out_path

if __name__ == '__main__':
    build_complete_report()
